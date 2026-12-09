//! Transactional email over SMTP: verification / sign-in / reset codes and the welcome email.
//! Port 465 uses implicit TLS, any other port STARTTLS. Without SMTP_USER no login is sent
//! (IP-authenticated relay such as smtp-relay.gmail.com). Sending runs in the background so request
//! latency (and therefore timing) does not depend on the mail server.
//!
//! A relay that drops the connection is not an answer about the client's address, so every email is tried
//! again (`Tries`), and a second relay takes over when `SMTP_FALLBACK_HOST` names one. Sign-in codes went
//! missing on 11, 16 and 17 November 2026 because one broken TLS connection was the end of the matter.
//!
//! Every email has a plain-text and an HTML part. The Aetheris Markets logo is embedded inline (cid:), so it shows
//! without remote images and without the web apps being publicly reachable.

use lettre::message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::extension::ClientId;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

use crate::identity::Purpose;
use crate::mail_i18n;

const LOGO_PNG: &[u8] = include_bytes!("../assets/email-logo.png");
const LOGO_CID: &str = "aetherismarkets-logo";

// Brand palette (matches the apps' dark theme).
const BG: &str = "#0b0b0e";
const CARD: &str = "#141418";
const LINE: &str = "#26262e";
const FG: &str = "#f5f5f7";
const FG2: &str = "#c7c7cf";
const FG3: &str = "#8e8e98";
const EMBER: &str = "#14898b";
const GOLD: &str = "#a65aa6";

#[derive(Clone)]
pub struct Mailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    /// Second relay, used when the first will not take a message (`SMTP_FALLBACK_HOST`).
    backup: Option<AsyncSmtpTransport<Tokio1Executor>>,
    from: Mailbox,
    links: Links,
}

/// How hard to try before giving up on a message.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Tries {
    /// Somebody is sitting in front of the screen waiting for this email: a sign-in code, a reset, a
    /// verification. Keep at it for about three minutes, which still fits inside the five minutes the
    /// shortest code lives.
    Waiting,
    /// Sent while a request is held open, so it cannot wait: one quick second try.
    Quick,
}

impl Tries {
    /// Seconds to wait before each attempt (the first is immediate).
    fn pauses(self) -> &'static [u64] {
        match self {
            Tries::Waiting => &[0, 3, 12, 45, 120],
            Tries::Quick => &[0, 2],
        }
    }
}

/// Is this failure worth another try?
///
/// A rejected recipient is final - the address does not exist, or its mailbox is full - and trying again only
/// annoys the relay. Everything else says nothing about this message: a dropped connection, a TLS session that
/// ended early, a throttle, an authentication hiccup, the whole mailbox suspended. Hostinger has done all of
/// those to us, and each one cost a client their sign-in code.
fn worth_another_try(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    ![
        "5.1.1", // user unknown
        "5.1.3", // bad address syntax
        "5.2.1", // mailbox disabled
        "5.2.2", // mailbox full
        "user unknown",
        "no such user",
        "does not exist",
        "mailbox full",
        "mailbox unavailable",
        "recipient address rejected",
        "reserved for documentation", // RFC 2606 test domains
    ]
    .iter()
    .any(|m| e.contains(m))
}

/// One SMTP relay from its settings: port 465 implicit TLS, anything else STARTTLS, and no login at all
/// without a user (a relay that trusts the server's IP, such as Google Workspace).
fn relay(s: &SmtpSettings<'_>, hello_domain: &str) -> anyhow::Result<AsyncSmtpTransport<Tokio1Executor>> {
    let builder = if s.port == 465 {
        AsyncSmtpTransport::<Tokio1Executor>::relay(s.host)?
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(s.host)?
    };
    // Greet the relay with our sending domain (Google's IP relay expects a domain of the Workspace).
    let hello = ClientId::Domain(hello_domain.to_string());
    let mut builder = builder.port(s.port).hello_name(hello).timeout(Some(std::time::Duration::from_secs(20)));
    if !s.user.is_empty() {
        builder = builder.credentials(Credentials::new(s.user.to_string(), s.password.to_string()));
    }
    Ok(builder.build())
}

/// Public URLs used in email buttons and the footer.
#[derive(Clone)]
pub struct Links {
    pub site: String,
    pub app: String,
    pub trade: String,
    pub support_email: String,
}

pub struct SmtpSettings<'a> {
    pub host: &'a str,
    pub port: u16,
    pub user: &'a str,
    pub password: &'a str,
    pub from: &'a str,
}

impl Mailer {
    /// `backup` is the relay to fall back on; without one, a provider that stops taking our mail stops sign-in.
    pub fn new(s: SmtpSettings, backup: Option<SmtpSettings>, links: Links) -> anyhow::Result<Self> {
        let from: Mailbox = s.from.parse()?;
        let domain = from.email.domain().to_string();
        let transport = relay(&s, &domain)?;
        let backup = backup.as_ref().map(|b| relay(b, &domain)).transpose()?;
        Ok(Self { transport, backup, from, links })
    }

    /// Checks the SMTP connection (used once at startup so a bad setup shows up in the log immediately).
    pub async fn test_connection(&self) -> anyhow::Result<bool> {
        Ok(self.transport.test_connection().await?)
    }

    /// The same check for the backup relay, or `None` when none is configured.
    pub async fn test_backup(&self) -> Option<anyhow::Result<bool>> {
        let b = self.backup.as_ref()?;
        Some(b.test_connection().await.map_err(Into::into))
    }

    /// `detail` names the change being confirmed (step-up codes only).
    pub async fn send_code(&self, to: &str, purpose: Purpose, code: &str, ttl_minutes: i64, detail: Option<&str>) -> anyhow::Result<()> {
        self.send_code_in("en", to, purpose, code, ttl_minutes, detail).await
    }

    /// `send_code` in the client's language (`mail_i18n`). The step-up `detail` is English-only, so other
    /// languages use a generic confirmation sentence.
    pub async fn send_code_in(&self, locale: &str, to: &str, purpose: Purpose, code: &str, ttl_minutes: i64, detail: Option<&str>) -> anyhow::Result<()> {
        let lang = mail_i18n::normalize(locale);
        let t = mail_i18n::texts(lang);
        let confirm_lead;
        let (subject, title, lead) = match purpose {
            Purpose::VerifyEmail => (t.verify_subject, t.verify_title, t.verify_lead),
            Purpose::Login => (t.login_subject, t.login_title, t.login_lead),
            Purpose::ResetPassword => (t.reset_subject, t.reset_title, t.reset_lead),
            Purpose::Confirm => {
                let lead = if lang == "en" {
                    confirm_lead = format!(
                        "You asked to {} in the Aetheris Client Area. Enter this code to confirm it.",
                        detail.unwrap_or("make a change to your account")
                    );
                    confirm_lead.as_str()
                } else {
                    t.confirm_lead
                };
                (t.confirm_subject, t.confirm_title, lead)
            }
        };
        let lead_html = html_escape(lead);
        let warn = if purpose == Purpose::Confirm { t.warn_confirm } else { t.warn_code };
        let spaced: String = code.chars().map(|c| c.to_string()).collect::<Vec<_>>().join(" ");
        let ttl = ttl_minutes.to_string();
        let text = format!(
            "{title}\n\n{lead}\n\n{your_code}: {code}\n\n{expires} {warn}\n\n{footer}",
            your_code = t.your_code,
            expires = t.text_expires.replace("{minutes}", &ttl),
            footer = self.text_footer_in(lang)
        );
        let your_code = t.your_code;
        let expires_html = t.expires_in.replace("{minutes}", &ttl);
        // digits separated by spaces would be reordered inside right-to-left text
        let code_dir = if mail_i18n::is_rtl(lang) { r#" dir="ltr""# } else { "" };
        let body = format!(
            r#"<h1 style="margin:0 0 10px;font-size:22px;line-height:1.3;font-weight:700;color:{FG}">{title}</h1>
<p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:{FG2}">{lead_html}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="background:{BG};border:1px solid {LINE};border-radius:12px;padding:20px 12px">
<div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:{FG3};margin-bottom:8px">{your_code}</div>
<div{code_dir} style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;line-height:1.2;font-weight:700;letter-spacing:8px;white-space:nowrap;color:{EMBER}">{code}</div>
<div style="font-size:12px;color:{FG3};margin-top:10px">{expires_html}</div>
</td></tr></table>
<p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:{FG3}">{warn}</p>"#
        );
        let tag = if matches!(purpose, Purpose::VerifyEmail) { "Verification" } else { "Security" };
        self.send_in(lang, to, subject, &format!("{title}: {code}"), &text, &body, tag).await
    }

    /// Sent once, right after a client verifies their email address.
    pub async fn send_welcome(&self, to: &str, first_name: &str) -> anyhow::Result<()> {
        self.send_welcome_in("en", to, first_name).await
    }

    /// `send_welcome` in the client's language (`mail_i18n`).
    pub async fn send_welcome_in(&self, locale: &str, to: &str, first_name: &str) -> anyhow::Result<()> {
        let lang = mail_i18n::normalize(locale);
        let t = mail_i18n::texts(lang);
        let name = html_escape(first_name);
        let Links { app, trade, .. } = &self.links;
        let text = format!(
            "{heading}\n\n{intro}\n\n1. {s1}: {app}/profile/verification\n2. {s2}: {app}/wallet/deposit\n3. {s3}: {app}/accounts/new\n4. {s4}: {trade}\n\n{help}\n\n{footer}",
            heading = t.welcome_text_heading.replace("{name}", first_name),
            intro = t.welcome_text_intro,
            s1 = t.step1_title,
            s2 = t.text_step2,
            s3 = t.step3_title,
            s4 = t.text_step4,
            help = t.text_help.replace("{support}", &self.links.support_email),
            footer = self.text_footer_in(lang)
        );
        let step = |n: &str, title: &str, desc: &str| {
            format!(
                r#"<tr><td style="padding:0 0 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="36" valign="top"><div style="width:28px;height:28px;border-radius:14px;background:{BG};border:1px solid {LINE};color:{GOLD};font-size:13px;font-weight:700;line-height:28px;text-align:center">{n}</div></td>
<td valign="top" style="padding-left:6px"><div style="font-size:15px;font-weight:600;color:{FG}">{title}</div><div style="font-size:13px;line-height:1.55;color:{FG3};margin-top:2px">{desc}</div></td>
</tr></table></td></tr>"#
            )
        };
        let steps = [
            step("1", t.step1_title, t.step1_desc),
            step("2", t.step2_title, t.step2_desc),
            step("3", t.step3_title, t.step3_desc),
            step("4", t.step4_title, t.step4_desc),
        ]
        .concat();
        let heading = t.welcome_heading.replace("{name}", &name);
        let (intro, open_account, launch_trader, questions) = (t.welcome_intro, t.open_account_button, t.launch_trader_button, t.questions);
        let body = format!(
            r#"<h1 style="margin:0 0 10px;font-size:24px;line-height:1.3;font-weight:700;color:{FG}">{heading}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:{FG2}">{intro}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{steps}</table>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:10px 0 6px"><tr>
<td style="border-radius:10px;background:{EMBER}"><a href="{app}/accounts/new" style="display:inline-block;padding:13px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">{open_account}</a></td>
<td width="10"></td>
<td style="border-radius:10px;border:1px solid {LINE};background:{BG}"><a href="{trade}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:600;color:{FG};text-decoration:none;border-radius:10px">{launch_trader}</a></td>
</tr></table>
<p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:{FG3}">{questions}</p>"#
        );
        self.send_in(lang, to, t.welcome_subject, t.welcome_preheader, &text, &body, "Welcome").await
    }

    /// Identity verification (KYC) status emails: submitted, approved, rejected (with reason), more information needed.
    pub async fn send_kyc(&self, to: &str, first_name: &str, mail: &KycMail) -> anyhow::Result<()> {
        let c = kyc_content(mail, first_name, &self.links.app);
        let name = html_escape(first_name);
        let paras: String = c
            .paragraphs
            .iter()
            .map(|p| format!(r#"<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:{FG2}">{}</p>"#, html_escape(p)))
            .collect();
        let list = if c.items.is_empty() {
            String::new()
        } else {
            let rows: String = c
                .items
                .iter()
                .map(|i| format!(r#"<tr><td style="padding:8px 12px;border-top:1px solid {LINE};font-size:14px;color:{FG}">{}</td></tr>"#, html_escape(i)))
                .collect();
            format!(r#"<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{BG};border:1px solid {LINE};border-radius:12px;margin:4px 0 18px;border-collapse:separate;overflow:hidden"><tr><td style="padding:10px 12px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:{FG3}">{}</td></tr>{rows}</table>"#, html_escape(c.items_title))
        };
        let note = c
            .note
            .as_deref()
            .map(|n| format!(r#"<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="background:{BG};border:1px solid {LINE};border-left:3px solid {GOLD};border-radius:10px;padding:12px 14px;font-size:14px;line-height:1.6;color:{FG}">{}</td></tr></table>"#, html_escape(n)))
            .unwrap_or_default();
        let (title, reference) = (html_escape(&c.title), html_escape(&c.reference));
        let body = format!(
            r#"<h1 style="margin:0 0 10px;font-size:22px;line-height:1.3;font-weight:700;color:{FG}">{title}</h1>
<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:{FG2}">Hi {name},</p>
{paras}{list}{note}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 6px"><tr>
<td style="border-radius:10px;background:{EMBER}"><a href="{href}" style="display:inline-block;padding:13px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">{button}</a></td>
</tr></table>
<p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:{FG3}">Reference {reference}. Questions? Just reply to this email.</p>"#,
            href = c.href,
            button = html_escape(c.button),
        );
        let mut text = format!("{}\n\nHi {first_name},\n\n{}\n", c.title, c.paragraphs.join("\n\n"));
        if !c.items.is_empty() {
            text.push_str(&format!("\n{}:\n{}\n", c.items_title, c.items.iter().map(|i| format!("- {i}")).collect::<Vec<_>>().join("\n")));
        }
        if let Some(n) = &c.note {
            text.push_str(&format!("\n{n}\n"));
        }
        text.push_str(&format!("\n{}: {}\n\nReference {}.\n\n{}", c.button, c.href, c.reference, self.text_footer()));
        self.send_in("en", to, &c.subject, &c.preheader, &text, &body, "Verification").await
    }

    /// Back Office invite: a one-time link to set a password (the first sign-in then asks for an emailed code).
    #[allow(clippy::too_many_arguments)]
    pub async fn send_staff_invite(&self, to: &str, name: &str, inviter: &str, tenant: &str, role: &str, url: &str, hours: i64) -> anyhow::Result<()> {
        let (n, i, t, r) = (html_escape(name), html_escape(inviter), html_escape(tenant), html_escape(role));
        let text = format!(
            "Hi {name},\n\n{inviter} invited you to the {tenant} Back Office as {role}.\n\nSet your password: {url}\n\nThe link works once and expires in {hours} hours. Each sign-in also asks for a one-time code sent to this address.\n\n{footer}",
            footer = self.text_footer()
        );
        let body = format!(
            r#"<h1 style="margin:0 0 10px;font-size:22px;line-height:1.3;font-weight:700;color:{FG}">You're invited to the {t} Back Office</h1>
<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:{FG2}">Hi {n}, {i} added you as <strong style="color:{FG}">{r}</strong>. Set a password to activate your account.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 6px"><tr>
<td style="border-radius:10px;background:{EMBER}"><a href="{url}" style="display:inline-block;padding:13px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">Set your password</a></td>
</tr></table>
<p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:{FG3}">The link works once and expires in {hours} hours. Every sign-in also asks for a one-time code sent to this address. If you weren't expecting this, ignore this email.</p>"#
        );
        self.send_in("en", to, &format!("Your invite to the {tenant} Back Office"), "Set your password to activate your staff account.", &text, &body, "Back Office").await
    }

    /// `lang` sets the layout's language, text direction and footer copy (`mail_i18n`); `tag` is the small
    /// category label at the top of the frame.
    async fn send_in(&self, lang: &str, to: &str, subject: &str, preheader: &str, text: &str, body_html: &str, tag: &str) -> anyhow::Result<()> {
        let html = self.layout(lang, preheader, body_html, tag);
        let logo = Attachment::new_inline(LOGO_CID.to_string()).body(LOGO_PNG.to_vec(), "image/png".parse()?);
        let reply_to: Mailbox = format!("Aetheris Markets Support <{}>", self.links.support_email).parse()?;
        let msg = Message::builder()
            .from(self.from.clone())
            .reply_to(reply_to)
            .to(to.parse()?)
            .subject(subject)
            .multipart(
                MultiPart::alternative()
                    .singlepart(SinglePart::builder().header(ContentType::TEXT_PLAIN).body(text.to_string()))
                    .multipart(
                        MultiPart::related()
                            .singlepart(SinglePart::builder().header(ContentType::TEXT_HTML).body(html))
                            .singlepart(logo),
                    ),
            )?;
        self.deliver(msg, to, Tries::Waiting).await
    }

    /// Hands a message to a relay, trying again while the client could still use it.
    ///
    /// Each attempt offers the message to the first relay and then, if it is refused, to the backup. The
    /// message is only dropped once a relay says the recipient itself is wrong, or the tries run out - never
    /// because one connection broke.
    async fn deliver(&self, msg: Message, to: &str, tries: Tries) -> anyhow::Result<()> {
        let masked = crate::validate::mask_email(to);
        let mut last = String::new();
        let pauses = tries.pauses();
        for (i, pause) in pauses.iter().enumerate() {
            if *pause > 0 {
                tokio::time::sleep(std::time::Duration::from_secs(*pause)).await;
            }
            for (name, transport) in self.relays() {
                match transport.send(msg.clone()).await {
                    Ok(_) => {
                        if i > 0 || name != "primary" {
                            tracing::warn!(to = %masked, attempt = i + 1, relay = name, "the email went out after the first try failed");
                        }
                        return Ok(());
                    }
                    Err(e) => {
                        last = e.to_string();
                        if !worth_another_try(&last) {
                            return Err(anyhow::anyhow!(last));
                        }
                        tracing::warn!(to = %masked, attempt = i + 1, of = pauses.len(), relay = name, error = %last, "the relay did not take the email; trying again");
                    }
                }
            }
        }
        Err(anyhow::anyhow!(last))
    }

    /// The relays to offer a message to, in order.
    fn relays(&self) -> Vec<(&'static str, &AsyncSmtpTransport<Tokio1Executor>)> {
        let mut v: Vec<(&'static str, &AsyncSmtpTransport<Tokio1Executor>)> = vec![("primary", &self.transport)];
        if let Some(b) = &self.backup {
            v.push(("backup", b));
        }
        v
    }

    /// The shared frame (crates/mailframe). Each template writes its heading as the first `<h1>` of its body; the
    /// frame draws that heading itself, big and in the brand's red, so it is lifted out here.
    fn layout(&self, lang: &str, preheader: &str, body: &str, tag: &str) -> String {
        let Links { site, support_email, app, .. } = &self.links;
        let lang = mail_i18n::normalize(lang);
        let t = mail_i18n::texts(lang);
        let (title, body) = split_heading(body);
        let footer = format!(
            r#"{}<br><a href="mailto:{support_email}" style="color:{FG2};text-decoration:none">{support_email}</a><br><br><span style="color:#6b6b75">{}</span>"#,
            t.footer_reason, t.risk_warning
        );
        let assets = format!("{}/assets/email", app.trim_end_matches('/'));
        let hero = format!("{assets}/hero.png");
        let bg = format!("{assets}/ground.jpg");
        mailframe::html(&mailframe::Frame {
            lang,
            rtl: mail_i18n::is_rtl(lang),
            preheader,
            logo_src: &format!("cid:{LOGO_CID}"),
            tag,
            title: &title,
            hero_src: Some(&hero),
            body_html: body,
            facts: &[],
            note: None,
            button: None,
            footer_html: &footer,
            site_url: site,
            brand: "Aetheris Markets",
            year: chrono::Utc::now().format("%Y").to_string().parse().unwrap_or(2026),
            bg_src: Some(&bg),
        })
    }

    fn text_footer(&self) -> String {
        self.text_footer_in("en")
    }

    fn text_footer_in(&self, lang: &str) -> String {
        format!("Aetheris Markets · {} · {}\n{}", self.links.site, self.links.support_email, mail_i18n::texts(lang).risk_warning_text)
    }
}

// ---------- marketing emails (journeys, D144) ----------

/// Tenant brand used by marketing emails. Aetheris Markets uses the inline logo; other tenants their https logo or name.
#[derive(Clone, Debug)]
pub struct MailBrand {
    pub name: String,
    pub primary: String,
    pub accent: String,
    /// https:// logo URL (other tenants); None = inline Aetheris Markets logo when `aetherismarkets_logo`, else the name as text.
    pub logo_url: Option<String>,
    pub aetherismarkets_logo: bool,
    pub site_url: String,
    pub support_email: String,
}

/// One marketing email: heading, paragraphs (blank-line separated), optional button, unsubscribe link.
#[derive(Clone, Debug)]
pub struct MarketingMail {
    pub subject: String,
    pub preheader: String,
    pub heading: String,
    pub body: String,
    pub button: Option<(String, String)>,
    pub unsubscribe_url: String,
}

fn safe_color(c: &str, fallback: &str) -> String {
    let ok = c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit());
    if ok { c.to_string() } else { fallback.to_string() }
}

/// Renders a marketing email in the transactional design with the tenant's brand. Returns (text, html).
pub fn render_marketing(b: &MailBrand, m: &MarketingMail) -> (String, String) {
    let primary = safe_color(&b.primary, EMBER);
    let accent = safe_color(&b.accent, GOLD);
    let paras: Vec<&str> = m.body.split("\n\n").map(str::trim).filter(|p| !p.is_empty()).collect();
    let mut text = format!("{}\n\n{}\n", m.heading, paras.join("\n\n"));
    if let Some((label, url)) = &m.button {
        text.push_str(&format!("\n{label}: {url}\n"));
    }
    text.push_str(&format!(
        "\n{} · {} · {}\nYou get this email because you allowed news and offers from {}. Unsubscribe: {}\n",
        b.name, b.site_url, b.support_email, b.name, m.unsubscribe_url
    ));
    let body_html: String = paras
        .iter()
        .map(|p| format!(r#"<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:{FG2}">{}</p>"#, html_escape(p).replace('\n', "<br>")))
        .collect();
    let button_html = m
        .button
        .as_ref()
        .map(|(label, url)| {
            format!(
                r#"<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 6px"><tr><td style="border-radius:10px;background:{primary}"><a href="{}" style="display:inline-block;padding:13px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">{}</a></td></tr></table>"#,
                html_escape(url),
                html_escape(label)
            )
        })
        .unwrap_or_default();
    let name = html_escape(&b.name);
    let logo = match (&b.logo_url, b.aetherismarkets_logo) {
        (Some(u), _) => format!(r#"<img src="{}" height="36" alt="{name}" style="display:block;border:0;outline:none;height:36px;max-width:180px">"#, html_escape(u)),
        // 216x40 keeps the wordmark's own 1947:361 — the artwork is wider than the 3:1 mark it replaced, so the
        // box had to grow with it rather than squash it.
        (None, true) => format!(r#"<img src="cid:{LOGO_CID}" width="216" height="40" alt="{name}" style="display:block;border:0;outline:none;width:216px;height:40px">"#),
        (None, false) => format!(r#"<div style="font-size:20px;font-weight:700;letter-spacing:0.3px;color:{FG}">{name}</div>"#),
    };
    let site = html_escape(&b.site_url);
    let site_host = html_escape(b.site_url.trim_start_matches("https://").trim_start_matches("http://"));
    let support = html_escape(&b.support_email);
    let unsub = html_escape(&m.unsubscribe_url);
    let preheader = html_escape(&m.preheader);
    let heading = html_escape(&m.heading);
    let html = format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>{name}</title></head>
<body style="margin:0;padding:0;background:{BG};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:{FG}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:{BG}">{preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{BG}"><tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="padding:0 4px 18px">{logo}</td></tr>
<tr><td style="background:{CARD};border:1px solid {LINE};border-radius:16px;overflow:hidden">
<div style="height:3px;background:{primary};background-image:linear-gradient(90deg,{primary},{accent})"></div>
<div style="padding:30px 28px 28px"><h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;font-weight:700;color:{FG}">{heading}</h1>{body_html}{button_html}</div>
</td></tr>
<tr><td style="padding:20px 6px 0;font-size:12px;line-height:1.6;color:{FG3}">
<a href="{site}" style="color:{FG2};text-decoration:none">{site_host}</a> · <a href="mailto:{support}" style="color:{FG2};text-decoration:none">{support}</a><br>
You get this email because you allowed news and offers from {name}. <a href="{unsub}" style="color:{FG2};text-decoration:underline">Unsubscribe</a><br><br>
<span style="color:#6b6b75">Risk warning: CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. Only trade with money you can afford to lose.</span>
</td></tr>
</table></td></tr></table></body></html>"#
    );
    (text, html)
}

impl Mailer {
    /// Sends a rendered marketing email (inline Aetheris Markets logo attached when the template uses it).
    pub async fn send_marketing(&self, to: &str, b: &MailBrand, m: &MarketingMail) -> anyhow::Result<()> {
        let (text, html) = render_marketing(b, m);
        let from = Mailbox::new(Some(b.name.clone()), self.from.email.clone());
        let reply_to: Mailbox = format!("{} Support <{}>", b.name.replace(['<', '>', '"', ','], ""), b.support_email).parse().unwrap_or_else(|_| self.from.clone());
        let html_part = SinglePart::builder().header(ContentType::TEXT_HTML).body(html);
        let alt = MultiPart::alternative().singlepart(SinglePart::builder().header(ContentType::TEXT_PLAIN).body(text));
        let alt = if b.logo_url.is_none() && b.aetherismarkets_logo {
            let logo = Attachment::new_inline(LOGO_CID.to_string()).body(LOGO_PNG.to_vec(), "image/png".parse()?);
            alt.multipart(MultiPart::related().singlepart(html_part).singlepart(logo))
        } else {
            alt.singlepart(html_part)
        };
        let msg = Message::builder().from(from).reply_to(reply_to).to(to.parse()?).subject(&m.subject).multipart(alt)?;
        // sent from a request that is being held open, so this one cannot sit through the long schedule
        self.deliver(msg, to, Tries::Quick).await
    }
}

#[cfg(test)]
mod tests {
    use super::{worth_another_try, Tries};

    #[test]
    fn a_broken_connection_is_told_from_a_wrong_address() {
        // the relay, not the recipient: the code is still worth sending
        assert!(worth_another_try("network error: peer closed connection without sending TLS close_notify"));
        assert!(worth_another_try("permanent error (554): 5.7.1 Outbound sending is disabled for this account"));
        assert!(worth_another_try("transient error (421): 4.7.0 Try again later"));
        assert!(worth_another_try("Connection error: tls handshake eof"));
        assert!(worth_another_try("timed out"));
        // this address will never work, however often we ask
        assert!(!worth_another_try("permanent error (550): 5.1.1 <nope@gmail.com> User unknown"));
        assert!(!worth_another_try("permanent error (552): 5.2.2 Mailbox full"));
        assert!(!worth_another_try("permanent error (554): 5.7.1 Recipient domain is reserved for documentation (RFC 2606)"));
    }

    #[test]
    fn a_waiting_client_is_given_three_minutes_a_held_request_two_seconds() {
        let waiting: u64 = Tries::Waiting.pauses().iter().sum();
        assert!(waiting >= 150 && waiting < 300, "inside the five minutes the shortest code lives, got {waiting}s");
        assert!(Tries::Waiting.pauses().len() > Tries::Quick.pauses().len());
        assert!(Tries::Quick.pauses().iter().sum::<u64>() <= 5, "a held-open request cannot wait");
        assert_eq!(Tries::Waiting.pauses()[0], 0, "the first try is immediate");
    }
}

/// The text of a body's first `<h1>` (HTML entities left as they are) and the body without it.
fn split_heading(body: &str) -> (String, &str) {
    let b = body.trim_start();
    if !b.starts_with("<h1") {
        return (String::new(), body);
    }
    let Some(open_end) = b.find('>') else { return (String::new(), body) };
    let Some(close) = b.find("</h1>") else { return (String::new(), body) };
    let inner = &b[open_end + 1..close];
    let title = inner.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'");
    (title, b[close + "</h1>".len()..].trim_start())
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

// ---------- KYC emails ----------

/// A KYC decision or status change the client is told about by email.
#[derive(Clone, Debug)]
pub enum KycMail {
    Submitted { reference: String, hours: i64 },
    Approved { reference: String },
    Rejected { reference: String, reason: String, message: Option<String>, can_resubmit: bool },
    MoreInfo { reference: String, items: Vec<String>, message: Option<String> },
}

/// Rendered wording of a KYC email (shared by the SMTP mailer and the development log).
pub struct KycContent {
    pub subject: String,
    pub preheader: String,
    pub title: String,
    pub paragraphs: Vec<String>,
    pub items_title: &'static str,
    pub items: Vec<String>,
    pub note: Option<String>,
    pub button: &'static str,
    pub href: String,
    pub reference: String,
}

pub fn kyc_content(mail: &KycMail, _first_name: &str, app: &str) -> KycContent {
    let href = format!("{app}/profile/verification");
    match mail {
        KycMail::Submitted { reference, hours } => KycContent {
            subject: "We've received your verification documents".into(),
            preheader: format!("Usually reviewed within {hours} hours."),
            title: "Your documents are with our team".into(),
            paragraphs: vec![
                "Thanks for verifying your identity. Your documents passed our automatic checks and are now with our verification team.".into(),
                format!("Most reviews finish within {hours} hours. We'll email you as soon as there's a decision, and you can follow the status in your Client Area."),
                "You can keep trading and depositing in the meantime. Withdrawals unlock once your identity is verified.".into(),
            ],
            items_title: "",
            items: vec![],
            note: None,
            button: "Track verification",
            href,
            reference: reference.clone(),
        },
        KycMail::Approved { reference } => KycContent {
            subject: "Your identity is verified".into(),
            preheader: "Withdrawals are now unlocked on your Aetheris Markets account.".into(),
            title: "You're verified".into(),
            paragraphs: vec![
                "Good news: we've verified your identity. Withdrawals, partner payouts and higher limits are now unlocked on your account.".into(),
                "Your name and date of birth are now locked to your verified documents. If they ever need to change, contact support.".into(),
            ],
            items_title: "",
            items: vec![],
            note: None,
            button: "Go to your Client Area",
            href: app.to_string(),
            reference: reference.clone(),
        },
        KycMail::Rejected { reference, reason, message, can_resubmit } => KycContent {
            subject: "We couldn't verify your identity".into(),
            preheader: format!("Reason: {reason}"),
            title: "We couldn't verify your identity".into(),
            paragraphs: vec![
                format!("We reviewed your documents but couldn't approve them. Reason: {reason}."),
                if *can_resubmit {
                    "You can start a new verification with updated documents at any time from your Client Area.".into()
                } else {
                    "Please contact our support team if you have questions about this decision.".into()
                },
            ],
            items_title: "",
            items: vec![],
            note: message.clone(),
            button: if *can_resubmit { "Start again" } else { "View details" },
            href,
            reference: reference.clone(),
        },
        KycMail::MoreInfo { reference, items, message } => KycContent {
            subject: "We need one more thing to verify your identity".into(),
            preheader: "Upload the requested documents to finish verification.".into(),
            title: "We need a little more from you".into(),
            paragraphs: vec!["Our verification team reviewed your documents and needs the following before they can finish. You only need to upload these; everything else is kept.".into()],
            items_title: "Please upload",
            items: items.clone(),
            note: message.clone(),
            button: "Upload documents",
            href,
            reference: reference.clone(),
        },
    }
}
