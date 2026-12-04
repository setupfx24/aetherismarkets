//! Strategy marketplace (D83): publish a strategy version with a verified runtime track record, free or a
//! monthly price in USDT; subscribers either copy it (the version runs on their own account) or, when
//! the author allows it, clone the spec into their own strategies. Paid subscriptions are charged from the
//! subscriber's wallet and the author is credited the price minus the platform cut (wallet transfers,
//! kind `adjustment`, idempotent keys `algo:sub:<id>:<period>:debit|credit`). Listings are moderated.
//!
//! One subscription, one charge: a client's subscribe requests are serialised (per-client advisory lock), a live
//! subscription (active or being set up) refuses a second one for the listing, a retry with the same
//! `idempotencyKey` answers with the same subscription, and a setup that was interrupted (a lost answer, a
//! restart, a payment the wallet didn't confirm) is finished with the very same wallet transfer, never a new one.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use rust_decimal::prelude::{FromPrimitive, ToPrimitive};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;

use super::{Body, Res, b, f, i, s};
use crate::error::ApiError;
use crate::state::{AppState, User, audit, setting_f64, settings};
use crate::strategy::{build, insert, load_version, own_version};

/// A subscription being set up is leased to one worker at a time (the request that created it, a retry with the
/// same key, or the janitor) for this long: longer than any setup takes (wallet and engine calls time out at 20 s).
const SETUP_LEASE_SECS: f64 = 300.0;
/// A payment the wallet didn't confirm (or a refund it didn't book) is tried again no sooner than this.
const SETUP_RETRY_SECS: f64 = 30.0;

/// Verified track record of a deployment, computed from the engine's closed deals (never user input).
pub async fn track_record(st: &AppState, dep: i64) -> Result<Value, ApiError> {
    let d = sqlx::query("SELECT account_type, login, created_at, stopped_at, status, start_balance::float8 AS sb FROM deployments WHERE id = $1").bind(dep).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::not_found("Deployment"))?;
    let rows = sqlx::query("SELECT day, realized::float8 AS r, trades, wins FROM deployment_daily WHERE deployment_id = $1 ORDER BY day").bind(dep).fetch_all(&st.pool).await?;
    let start = d.get::<Option<f64>, _>("sb").filter(|v| *v > 0.0).unwrap_or(10_000.0);
    let (mut eq, mut peak, mut dd) = (start, start, 0.0f64);
    let mut curve = vec![];
    let (mut trades, mut wins, mut net) = (0i64, 0i64, 0.0f64);
    for r in &rows {
        let x: f64 = r.get("r");
        eq += x;
        net += x;
        trades += r.get::<i32, _>("trades") as i64;
        wins += r.get::<i32, _>("wins") as i64;
        peak = peak.max(eq);
        dd = dd.max((peak - eq) / peak * 100.0);
        curve.push(json!({"day": r.get::<chrono::NaiveDate, _>("day"), "realized": (x * 100.0).round() / 100.0, "equity": (eq * 100.0).round() / 100.0}));
    }
    let started: chrono::DateTime<chrono::Utc> = d.get("created_at");
    let end = d.get::<Option<chrono::DateTime<chrono::Utc>>, _>("stopped_at").unwrap_or_else(chrono::Utc::now);
    Ok(json!({
        "verified": true,
        "source": "Aetheris Markets runtime (closed deals on the trading engine)",
        "accountType": d.get::<String, _>("account_type"),
        "deploymentId": dep,
        "deploymentStatus": d.get::<String, _>("status"),
        "since": started,
        "days": ((end - started).num_hours() as f64 / 24.0 * 10.0).round() / 10.0,
        "trades": trades, "wins": wins,
        "winRate": if trades > 0 { (wins as f64 / trades as f64 * 1000.0).round() / 10.0 } else { 0.0 },
        "netProfit": (net * 100.0).round() / 100.0,
        "returnPct": (net / start * 10000.0).round() / 100.0,
        "maxDrawdownPct": (dd * 100.0).round() / 100.0,
        "startBalance": start,
        "curve": curve,
    }))
}

fn listing_view(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<i64, _>("id"), "title": r.get::<String, _>("title"), "description": r.get::<String, _>("description"),
        "author": r.get::<String, _>("author_name"), "authorUserId": r.get::<i64, _>("author_user_id"),
        "symbol": r.get::<String, _>("symbol"), "timeframe": r.get::<String, _>("timeframe"),
        "priceMonthly": r.get::<Decimal, _>("price_monthly").to_f64(), "currency": r.get::<String, _>("currency"), "allowClone": r.get::<bool, _>("allow_clone"),
        "status": r.get::<String, _>("status"), "moderationNote": r.get::<Option<String>, _>("moderation_note"),
        "rating": r.get::<f32, _>("rating_avg"), "ratings": r.get::<i32, _>("rating_count"), "subscribers": r.get::<i32, _>("subscribers"),
        "strategyId": r.get::<i64, _>("strategy_id"), "versionId": r.get::<i64, _>("version_id"), "trackDeploymentId": r.get::<i64, _>("track_deployment_id"),
        "createdAt": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"), "updatedAt": r.get::<chrono::DateTime<chrono::Utc>, _>("updated_at"),
        // house account (README "House accounts"): operated by the broker, shown with a disclosure label
        "house": r.try_get::<bool, _>("is_house").unwrap_or(false),
    })
}

/// A house listing's backtest, for display labelled as a backtest (simulated on history, not live results).
async fn house_backtest(st: &AppState, r: &sqlx::postgres::PgRow) -> Result<Value, ApiError> {
    let Some(bt) = r.try_get::<Option<i64>, _>("backtest_id").ok().flatten() else { return Ok(Value::Null) };
    let Some(x) = sqlx::query("SELECT summary, report, params FROM backtests WHERE id = $1 AND status = 'done'").bind(bt).fetch_optional(&st.pool).await? else { return Ok(Value::Null) };
    let rep: Value = x.get::<Option<Value>, _>("report").unwrap_or(Value::Null);
    let eq = rep["equity"].as_array().cloned().unwrap_or_default();
    let step = (eq.len() / 200).max(1);
    let curve: Vec<Value> = eq.iter().step_by(step).map(|p| json!({"t": p["t"], "equity": p["equity"]})).collect();
    Ok(json!({"kind": "backtest", "label": "Backtest: simulated on historical data, not live results", "id": bt, "summary": x.get::<Option<Value>, _>("summary"), "params": x.get::<Value, _>("params"),
              "curve": curve, "notes": rep["notes"], "model": rep["model"]}))
}

#[derive(Deserialize)]
pub struct BrowseQ {
    q: Option<String>,
    sort: Option<String>,
    symbol: Option<String>,
    price: Option<String>,
}

pub async fn browse(State(st): State<AppState>, u: User, Query(q): Query<BrowseQ>) -> Res {
    let order = match q.sort.as_deref() {
        Some("rating") => "l.rating_avg DESC, l.rating_count DESC",
        Some("subscribers") => "l.subscribers DESC",
        Some("price") => "l.price_monthly ASC",
        _ => "l.updated_at DESC",
    };
    let sql = format!(
        "SELECT l.* FROM listings l WHERE l.tenant_id = $1 AND l.status = 'approved'
           AND ($2::text IS NULL OR l.title ILIKE '%' || $2 || '%' OR l.description ILIKE '%' || $2 || '%' OR l.author_name ILIKE '%' || $2 || '%')
           AND ($3::text IS NULL OR l.symbol = $3)
           AND ($4::text IS NULL OR ($4 = 'free' AND l.price_monthly = 0) OR ($4 = 'paid' AND l.price_monthly > 0))
         ORDER BY {order} LIMIT 100"
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(&u.tenant)
        .bind(q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(60).collect::<String>()))
        .bind(q.symbol.as_deref().filter(|s| !s.is_empty()).map(str::to_uppercase))
        .bind(q.price.as_deref().filter(|s| *s == "free" || *s == "paid"))
        .fetch_all(&st.pool)
        .await?;
    let mut items = vec![];
    for r in &rows {
        let mut v = listing_view(r);
        let tr = track_record(&st, r.get("track_deployment_id")).await?;
        v["track"] = json!({"returnPct": tr["returnPct"], "winRate": tr["winRate"], "trades": tr["trades"], "maxDrawdownPct": tr["maxDrawdownPct"], "days": tr["days"], "accountType": tr["accountType"], "curve": tr["curve"].as_array().map(|c| c.iter().map(|p| p["equity"].clone()).collect::<Vec<_>>())});
        items.push(v);
    }
    let subs: Vec<i64> = sqlx::query_scalar("SELECT listing_id FROM subscriptions WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'").bind(&u.tenant).bind(u.id).fetch_all(&st.pool).await?;
    let cut = setting_f64(&settings(&st.pool, &u.tenant).await, "platformCutPct");
    Ok(Json(json!({"items": items, "subscribed": subs, "platformCutPct": cut})))
}

pub async fn listing(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> Res {
    let r = sqlx::query("SELECT * FROM listings WHERE id = $1 AND tenant_id = $2").bind(id).bind(&u.tenant).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::not_found("Listing"))?;
    let author = r.get::<i64, _>("author_user_id") == u.id;
    if r.get::<String, _>("status") != "approved" && !author {
        return Err(ApiError::not_found("Listing"));
    }
    let mut v = listing_view(&r);
    v["track"] = track_record(&st, r.get("track_deployment_id")).await?;
    if v["house"] == json!(true) {
        v["backtest"] = house_backtest(&st, &r).await?;
    }
    let ver = load_version(&st.pool, &u.tenant, r.get("version_id")).await?;
    if let Some(ver) = ver
        && let Ok(p) = ver.program(&st.specs)
    {
        let sp = &p.spec;
        // subscribers see the rules only when they may clone; everyone sees risk settings
        v["risk"] = json!({"sizing": sp.sizing, "maxLots": sp.max_lots, "sl": sp.sl, "tp": sp.tp, "trailing": sp.trailing, "sessions": sp.sessions, "days": sp.days, "maxTradesPerDay": sp.max_trades_per_day, "maxDailyLoss": sp.max_daily_loss, "oneAtATime": sp.one_at_a_time});
        v["kind"] = json!(ver.kind);
        if author || r.get::<bool, _>("allow_clone") {
            v["summary"] = crate::strategy::summary(&p);
        }
    }
    let reviews = sqlx::query("SELECT id, user_name, rating, comment, created_at, user_id FROM reviews WHERE listing_id = $1 AND status = 'visible' ORDER BY id DESC LIMIT 50").bind(id).fetch_all(&st.pool).await?;
    v["reviews"] = json!(reviews.iter().map(|x| json!({"id": x.get::<i64, _>("id"), "user": x.get::<String, _>("user_name"), "rating": x.get::<i32, _>("rating"), "comment": x.get::<String, _>("comment"), "createdAt": x.get::<chrono::DateTime<chrono::Utc>, _>("created_at"), "mine": x.get::<i64, _>("user_id") == u.id})).collect::<Vec<_>>());
    let sub = sqlx::query("SELECT id, mode, status, login, deployment_id, cloned_strategy_id, period_end, auto_renew, setup FROM subscriptions WHERE listing_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 1").bind(id).bind(u.id).fetch_optional(&st.pool).await?;
    // `setup`: the payment and the copy / clone are still being finished (status stays `past_due` until `active`)
    v["subscription"] = sub.map(|x| json!({"id": x.get::<i64, _>("id"), "mode": x.get::<String, _>("mode"), "status": x.get::<String, _>("status"), "login": x.get::<Option<i64>, _>("login"), "deploymentId": x.get::<Option<i64>, _>("deployment_id"), "clonedStrategyId": x.get::<Option<i64>, _>("cloned_strategy_id"), "periodEnd": x.get::<Option<chrono::DateTime<chrono::Utc>>, _>("period_end"), "autoRenew": x.get::<bool, _>("auto_renew"), "setup": x.get::<bool, _>("setup")})).unwrap_or(Value::Null);
    v["isAuthor"] = json!(author);
    v["platformCutPct"] = json!(setting_f64(&settings(&st.pool, &u.tenant).await, "platformCutPct"));
    Ok(Json(v))
}

fn price(v: &Value) -> Result<Decimal, ApiError> {
    let p = f(v, "priceMonthly").unwrap_or(0.0);
    if !(0.0..=10_000.0).contains(&p) {
        return Err(ApiError::validation("priceMonthly", "Price must be between 0 (free) and 10,000 USDT a month."));
    }
    Ok(Decimal::from_f64(p).unwrap_or_default().round_dp(2))
}

pub async fn publish(State(st): State<AppState>, u: User, Body(v): Body<Value>) -> Res {
    let sid = i(&v, "strategyId").ok_or_else(|| ApiError::validation("strategyId", "Choose a strategy."))?;
    let ver = own_version(&st.pool, &u.tenant, u.id, sid, i(&v, "versionId")).await?.ok_or_else(|| ApiError::not_found("Strategy"))?;
    if !ver.valid {
        return Err(ApiError::unprocessable("invalid_strategy", "Only a valid strategy version can be published."));
    }
    let dep = i(&v, "deploymentId").ok_or_else(|| ApiError::validation("deploymentId", "Choose the deployment whose results verify this strategy."))?;
    let d = sqlx::query("SELECT strategy_id, user_id, subscription_id FROM deployments WHERE id = $1 AND tenant_id = $2").bind(dep).bind(&u.tenant).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::not_found("Deployment"))?;
    if d.get::<i64, _>("user_id") != u.id || d.get::<i64, _>("strategy_id") != sid || d.get::<Option<i64>, _>("subscription_id").is_some() {
        return Err(ApiError::validation("deploymentId", "The track record must come from your own deployment of this strategy."));
    }
    let tr = track_record(&st, dep).await?;
    let min = settings(&st.pool, &u.tenant).await.get("minTrackTrades").and_then(Value::as_i64).unwrap_or(1);
    if tr["trades"].as_i64().unwrap_or(0) < min {
        return Err(ApiError::unprocessable("track_record", format!("The deployment needs at least {min} closed trade(s) before the strategy can be published.")));
    }
    let exists: i64 = sqlx::query_scalar("SELECT count(*) FROM listings WHERE strategy_id = $1 AND status IN ('pending','approved')").bind(sid).fetch_one(&st.pool).await?;
    if exists > 0 {
        return Err(ApiError::conflict("exists", "This strategy already has a listing. Edit it instead."));
    }
    let title = s(&v, "title").unwrap_or(&ver.name).chars().take(80).collect::<String>();
    let desc = s(&v, "description").unwrap_or("").chars().take(4000).collect::<String>();
    if desc.chars().count() < 20 {
        return Err(ApiError::validation("description", "Describe the strategy in at least 20 characters (idea, markets, risk)."));
    }
    let p = ver.program(&st.specs).map_err(|m| ApiError::unprocessable("invalid_strategy", m))?;
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO listings (tenant_id, author_user_id, author_name, strategy_id, version_id, track_deployment_id, title, description, symbol, timeframe, price_monthly, allow_clone) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id",
    )
    .bind(&u.tenant)
    .bind(u.id)
    .bind(&u.name)
    .bind(sid)
    .bind(ver.id)
    .bind(dep)
    .bind(&title)
    .bind(&desc)
    .bind(&p.spec.symbol)
    .bind(&p.spec.timeframe)
    .bind(price(&v)?)
    .bind(b(&v, "allowClone").unwrap_or(false))
    .fetch_one(&st.pool)
    .await?;
    audit(&st.pool, &u.tenant, &format!("user:{}", u.id), "listing.publish", &format!("listing:{id}"), json!({"strategy": sid, "version": ver.id})).await;
    Ok(Json(json!({"id": id, "status": "pending", "message": "Submitted for review. It appears in the marketplace once approved."})))
}

pub async fn edit(State(st): State<AppState>, u: User, Path(id): Path<i64>, Body(v): Body<Value>) -> Res {
    let r = sqlx::query("SELECT author_user_id, status FROM listings WHERE id = $1 AND tenant_id = $2").bind(id).bind(&u.tenant).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::not_found("Listing"))?;
    if r.get::<i64, _>("author_user_id") != u.id {
        return Err(ApiError::not_found("Listing"));
    }
    if let Some(t) = s(&v, "title") {
        sqlx::query("UPDATE listings SET title = $2, updated_at = now() WHERE id = $1").bind(id).bind(t.chars().take(80).collect::<String>()).execute(&st.pool).await?;
    }
    if let Some(d) = s(&v, "description") {
        sqlx::query("UPDATE listings SET description = $2, updated_at = now() WHERE id = $1").bind(id).bind(d.chars().take(4000).collect::<String>()).execute(&st.pool).await?;
    }
    if v.get("priceMonthly").is_some() {
        // a new price applies to new subscriptions and renewals
        sqlx::query("UPDATE listings SET price_monthly = $2, updated_at = now() WHERE id = $1").bind(id).bind(price(&v)?).execute(&st.pool).await?;
    }
    if let Some(c) = b(&v, "allowClone") {
        sqlx::query("UPDATE listings SET allow_clone = $2, updated_at = now() WHERE id = $1").bind(id).bind(c).execute(&st.pool).await?;
    }
    match s(&v, "status") {
        Some("unlisted") => {
            sqlx::query("UPDATE listings SET status = 'unlisted', updated_at = now() WHERE id = $1").bind(id).execute(&st.pool).await?;
        }
        Some("pending") if r.get::<String, _>("status") == "unlisted" => {
            sqlx::query("UPDATE listings SET status = 'pending', updated_at = now() WHERE id = $1").bind(id).execute(&st.pool).await?;
        }
        Some(_) => return Err(ApiError::validation("status", "Authors can unlist a listing or resubmit it for review.")),
        None => {}
    }
    Ok(Json(json!({"status": "ok"})))
}

/// The wallet didn't answer the debit (twice): it may or may not have been booked.
fn payment_pending() -> ApiError {
    ApiError::coded(StatusCode::SERVICE_UNAVAILABLE, "payment_pending", "The wallet didn't confirm the payment yet. The subscription is finished automatically once it does, and nothing is charged twice.")
}

/// Charges one period: subscriber debit, author credit (price − platform cut). Idempotent per period: both
/// transfers have fixed keys (a repeat is answered by the wallet with the transfer it already booked) and the
/// payment is recorded once, so a setup finished later never charges twice. A debit the wallet didn't answer is
/// sent once more with the same key; still unanswered, the error is `payment_pending`.
pub async fn charge(st: &AppState, tenant: &str, sub: i64, subscriber: i64, author: i64, amount: Decimal, period_start: chrono::DateTime<chrono::Utc>, title: &str) -> Result<(), ApiError> {
    let cut = Decimal::from_f64(setting_f64(&settings(&st.pool, tenant).await, "platformCutPct").clamp(0.0, 100.0)).unwrap_or_default();
    let fee = (amount * cut / Decimal::from(100)).round_dp(2);
    let author_amount = amount - fee;
    let period = period_start.format("%Y%m%d").to_string();
    let period_end = period_start + chrono::Duration::days(30);
    let fail = |code: &'static str, msg: String| ApiError::unprocessable(code, msg);
    if st.wallet.token.is_empty() && !st.cfg.dev_mode {
        return Err(ApiError::unavailable("Payments are not configured (wallet service)."));
    }
    let (debit_key, price, reference, note) = (format!("algo:sub:{sub}:{period}:debit"), amount.to_string(), format!("algo-sub-{sub}"), format!("Strategy subscription: {title}"));
    let send = || st.wallet.transfer(tenant, &debit_key, subscriber, &price, "debit", "adjustment", &reference, &note);
    let debit = match send().await {
        Ok(d) => d,
        Err(e) => {
            tracing::warn!(sub, error = %e, "subscription debit unanswered; sending it again with the same key");
            send().await.map_err(|_| payment_pending())?
        }
    };
    if let Err((status, code, msg)) = debit {
        let _ = sqlx::query("INSERT INTO subscription_payments (tenant_id, subscription_id, amount, platform_fee, author_amount, cut_pct, period_start, period_end, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'failed',$9)")
            .bind(tenant)
            .bind(sub)
            .bind(amount)
            .bind(fee)
            .bind(author_amount)
            .bind(cut)
            .bind(period_start)
            .bind(period_end)
            .bind(format!("{code}: {msg}"))
            .execute(&st.pool)
            .await;
        return Err(if code == "insufficient_funds" { fail("insufficient_funds", format!("Your wallet balance is below {amount} USDT. Deposit USDT to subscribe.")) } else { ApiError::coded(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY), "wallet_error", msg) });
    }
    if author_amount > Decimal::ZERO {
        // a failed author credit is logged (same idempotency key if it is re-sent); see README known gaps
        let credit = st
            .wallet
            .transfer(tenant, &format!("algo:sub:{sub}:{period}:credit"), author, &author_amount.to_string(), "credit", "adjustment", &reference, &format!("Strategy subscription revenue: {title} (platform fee {fee})"))
            .await;
        if !matches!(credit, Ok(Ok(_))) {
            tracing::warn!(sub, "author credit failed; will be retried");
        }
    }
    // recorded once per period, however often the (idempotent) charge ran
    sqlx::query(
        "INSERT INTO subscription_payments (tenant_id, subscription_id, amount, platform_fee, author_amount, cut_pct, period_start, period_end, status)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,'completed'
         WHERE NOT EXISTS (SELECT 1 FROM subscription_payments WHERE subscription_id = $2 AND period_start = $7 AND status = 'completed')",
    )
    .bind(tenant)
    .bind(sub)
    .bind(amount)
    .bind(fee)
    .bind(author_amount)
    .bind(cut)
    .bind(period_start)
    .bind(period_end)
    .execute(&st.pool)
    .await?;
    Ok(())
}

/// The client's idempotency key for a subscribe request (optional): 1–80 letters, digits, `-` or `_`.
fn request_key(v: &Value) -> Result<Option<String>, ApiError> {
    match v.get("idempotencyKey") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(k)) if (1..=80).contains(&k.len()) && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') => Ok(Some(k.clone())),
        _ => Err(ApiError::validation("idempotencyKey", "idempotencyKey: 1–80 letters, digits, - or _.")),
    }
}

const BY_KEY: &str = "SELECT id, listing_id FROM subscriptions WHERE tenant_id = $1 AND user_id = $2 AND request_key = $3";

/// Subscribes to a listing (copy or clone; paid from the wallet). Body `{mode, login?, risk?, idempotencyKey?}`.
pub async fn subscribe(State(st): State<AppState>, u: User, Path(id): Path<i64>, Body(v): Body<Value>) -> Res {
    let key = request_key(&v)?;
    // a retry of a request already made: that subscription, whatever happened to the listing since
    if let Some(k) = &key
        && let Some((sub, listing)) = sqlx::query_as::<_, (i64, i64)>(BY_KEY).bind(&u.tenant).bind(u.id).bind(k).fetch_optional(&st.pool).await?
    {
        return replay(&st, id, sub, listing).await;
    }
    let l = sqlx::query("SELECT * FROM listings WHERE id = $1 AND tenant_id = $2 AND status = 'approved'").bind(id).bind(&u.tenant).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::not_found("Listing"))?;
    let author: i64 = l.get("author_user_id");
    if author == u.id {
        return Err(ApiError::conflict("own_listing", "You can't subscribe to your own strategy."));
    }
    let mode = s(&v, "mode").unwrap_or("copy");
    if mode != "copy" && mode != "clone" {
        return Err(ApiError::validation("mode", "mode must be copy or clone"));
    }
    if mode == "clone" && !l.get::<bool, _>("allow_clone") {
        return Err(ApiError::unprocessable("clone_not_allowed", "The author doesn't allow cloning this strategy; copy it to your account instead."));
    }
    let login = if mode == "copy" { Some(i(&v, "login").ok_or_else(|| ApiError::validation("login", "Choose the account the strategy runs on."))?) } else { None };
    if let Some(login) = login {
        st.engine.account(&u.tenant, u.id, login).await.map_err(|_| ApiError::unavailable("Trading service is unavailable."))?.ok_or_else(|| ApiError::not_found("Trading account"))?;
    }
    let amount: Decimal = l.get("price_monthly");
    let title: String = l.get("title");
    let now = chrono::Utc::now();
    // what finishing the setup needs later: the copy's limits and the title the payment is booked with
    let request = json!({"risk": crate::api::deployments::clean_risk(&v), "title": title});

    // One subscribe at a time per client: the live-subscription check and the new row are one atomic step, so two
    // quick requests (a double tap, two devices, a retry racing the first) can't both create and charge one.
    let mut tx = st.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))").bind(format!("algo:subscribe:{}:{}", u.tenant, u.id)).execute(&mut *tx).await?;
    if let Some(k) = &key
        && let Some((sub, listing)) = sqlx::query_as::<_, (i64, i64)>(BY_KEY).bind(&u.tenant).bind(u.id).bind(k).fetch_optional(&mut *tx).await?
    {
        tx.commit().await?;
        return replay(&st, id, sub, listing).await;
    }
    let live: Option<bool> = sqlx::query_scalar("SELECT setup FROM subscriptions WHERE tenant_id = $1 AND listing_id = $2 AND user_id = $3 AND (status = 'active' OR setup) ORDER BY id DESC LIMIT 1")
        .bind(&u.tenant)
        .bind(id)
        .bind(u.id)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(setup) = live {
        return Err(ApiError::conflict("subscribed", if setup { "Your subscription to this strategy is being set up." } else { "You already subscribe to this strategy." }));
    }
    let sub: i64 = sqlx::query_scalar(
        "INSERT INTO subscriptions (tenant_id, listing_id, user_id, mode, login, price, period_start, period_end, status, setup, setup_until, request_key, request)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'past_due',TRUE,now() + make_interval(secs => $9),$10,$11) RETURNING id",
    )
    .bind(&u.tenant)
    .bind(id)
    .bind(u.id)
    .bind(mode)
    .bind(login)
    .bind(amount)
    .bind(now)
    .bind(if amount > Decimal::ZERO { Some(now + chrono::Duration::days(30)) } else { None })
    .bind(SETUP_LEASE_SECS)
    .bind(&key)
    .bind(&request)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    finish(&st, sub).await
}

/// A retry with a key that was already used: the same subscription, finished first when its setup was
/// interrupted and nobody is working on it.
async fn replay(st: &AppState, listing: i64, sub: i64, sub_listing: i64) -> Res {
    if sub_listing != listing {
        return Err(ApiError::conflict("idempotency_conflict", "This idempotency key was already used for another subscription."));
    }
    if claim(st, sub).await? {
        let Json(mut v) = finish(st, sub).await?;
        v["replayed"] = json!(true);
        return Ok(Json(v));
    }
    outcome(st, sub, true).await
}

/// Takes the lease of a setup nobody is working on (true), so only one worker finishes it.
async fn claim(st: &AppState, sub: i64) -> Result<bool, ApiError> {
    let got: Option<i64> = sqlx::query_scalar("UPDATE subscriptions SET setup_until = now() + make_interval(secs => $2) WHERE id = $1 AND setup AND (setup_until IS NULL OR setup_until <= now()) RETURNING id")
        .bind(sub)
        .bind(SETUP_LEASE_SECS)
        .fetch_optional(&st.pool)
        .await?;
    Ok(got.is_some())
}

/// What a subscribe request answers for an existing subscription: the subscription, or why it didn't go through.
async fn outcome(st: &AppState, sub: i64, replayed: bool) -> Res {
    let r = sqlx::query("SELECT status, mode, deployment_id, cloned_strategy_id, price, setup, failure FROM subscriptions WHERE id = $1").bind(sub).fetch_one(&st.pool).await?;
    if r.get::<bool, _>("setup") {
        return Err(ApiError::conflict("in_progress", "This subscription is still being set up. Check again in a moment."));
    }
    if let Some(f) = r.get::<Option<String>, _>("failure") {
        return Err(ApiError::conflict("subscription_failed", format!("This subscription didn't go through: {f}")));
    }
    Ok(Json(json!({
        "id": sub, "status": r.get::<String, _>("status"), "mode": r.get::<String, _>("mode"),
        "deploymentId": r.get::<Option<i64>, _>("deployment_id"), "clonedStrategyId": r.get::<Option<i64>, _>("cloned_strategy_id"),
        "charged": r.get::<Decimal, _>("price").to_f64(), "replayed": replayed,
    })))
}

/// Ends a setup that can't go through: cancelled, with the reason (a retry with the same key is told it).
async fn end_setup(st: &AppState, sub: i64, why: &str) -> Result<(), ApiError> {
    sqlx::query("UPDATE subscriptions SET status = 'cancelled', setup = FALSE, setup_until = NULL, cancelled_at = now(), auto_renew = FALSE, failure = $2 WHERE id = $1 AND setup")
        .bind(sub)
        .bind(why.chars().take(300).collect::<String>())
        .execute(&st.pool)
        .await?;
    Ok(())
}

/// Leaves a setup for another try (the client's retry with the same key, else the janitor) after `SETUP_RETRY_SECS`.
async fn retry_later(st: &AppState, sub: i64) -> Result<(), ApiError> {
    sqlx::query("UPDATE subscriptions SET setup_until = now() + make_interval(secs => $2) WHERE id = $1 AND setup").bind(sub).bind(SETUP_RETRY_SECS).execute(&st.pool).await?;
    Ok(())
}

/// Finishes a subscription being set up, under its lease: the payment (idempotent per subscription and period),
/// then the copy deployment or the clone (one this setup already made is kept), then active. A payment the wallet
/// didn't confirm leaves the setup for another try with the same transfer; a copy that can't start is refunded
/// (a refund the wallet didn't book is tried again too); anything else ends the setup, cancelled.
async fn finish(st: &AppState, sub: i64) -> Res {
    let Some(r) = sqlx::query(
        "SELECT s.tenant_id, s.user_id, s.listing_id, s.mode, s.login, s.price, s.period_start, s.created_at, s.request, l.version_id, l.author_user_id, l.title
         FROM subscriptions s JOIN listings l ON l.id = s.listing_id WHERE s.id = $1 AND s.setup",
    )
    .bind(sub)
    .fetch_optional(&st.pool)
    .await?
    else {
        // finished or ended meanwhile
        return outcome(st, sub, false).await;
    };
    let tenant: String = r.get("tenant_id");
    let u = User { tenant: tenant.clone(), id: r.get("user_id"), name: String::new() };
    let listing: i64 = r.get("listing_id");
    let mode: String = r.get("mode");
    let amount: Decimal = r.get("price");
    let req: Value = r.get("request");
    let title = req.get("title").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| r.get("title"));
    if amount > Decimal::ZERO
        && let Err(e) = charge(st, &tenant, sub, u.id, r.get("author_user_id"), amount, r.get("period_start"), &title).await
    {
        if e.code() == Some("payment_pending") {
            tracing::warn!(sub, "subscription payment not confirmed by the wallet; the setup is tried again later");
            retry_later(st, sub).await?;
        } else {
            end_setup(st, sub, &e.message()).await?;
        }
        return Err(e);
    }
    let vid: i64 = r.get("version_id");
    let since: DateTime<Utc> = r.get("created_at");
    let started: Result<(Option<i64>, Option<i64>), ApiError> = async {
        if mode == "copy" {
            let login: i64 = r.get::<Option<i64>, _>("login").ok_or_else(|| ApiError::validation("login", "Choose the account the strategy runs on."))?;
            // the deployment this setup already started before it was interrupted is kept
            let had: Option<i64> = sqlx::query_scalar("SELECT id FROM deployments WHERE subscription_id = $1 ORDER BY id DESC LIMIT 1").bind(sub).fetch_optional(&st.pool).await?;
            let dep = match had {
                Some(d) => d,
                None => crate::api::deployments::start(st, &u, vid, login, req.get("risk").cloned().unwrap_or_else(|| json!({})), Some(sub)).await?,
            };
            return Ok((Some(dep), None));
        }
        // so is the clone it already made
        let had: Option<i64> = sqlx::query_scalar("SELECT id FROM strategies WHERE tenant_id = $1 AND user_id = $2 AND origin = 'marketplace' AND source_listing_id = $3 AND created_at >= $4 ORDER BY id DESC LIMIT 1")
            .bind(&tenant)
            .bind(u.id)
            .bind(listing)
            .bind(since)
            .fetch_optional(&st.pool)
            .await?;
        if let Some(s) = had {
            return Ok((None, Some(s)));
        }
        let ver = load_version(&st.pool, &tenant, vid).await?.ok_or_else(|| ApiError::not_found("Strategy version"))?;
        let sym = ver.spec.get("symbol").and_then(Value::as_str).unwrap_or("EURUSD").to_string();
        let tf = ver.spec.get("timeframe").and_then(Value::as_str).unwrap_or("H1").to_string();
        let bl = build(&ver.kind, Some(&ver.spec), ver.source.as_deref(), &sym, &tf, &st.specs).map_err(|m| ApiError::unprocessable("invalid_strategy", m))?;
        Ok((None, Some(insert(&st.pool, &tenant, u.id, &format!("{title} (marketplace)"), "marketplace", Some(listing), &bl, Some(&format!("Cloned from marketplace listing #{listing}")), None).await?.0)))
    }
    .await;
    let (dep, cloned) = match started {
        Ok(x) => x,
        Err(e) => {
            // refund a paid first period when the copy could not start
            if amount > Decimal::ZERO {
                let refund = st.wallet.transfer(&tenant, &format!("algo:sub:{sub}:refund"), u.id, &amount.to_string(), "credit", "refund", &format!("algo-sub-{sub}"), &format!("Refund: {title} could not start")).await;
                if !matches!(refund, Ok(Ok(_))) {
                    tracing::error!(sub, "subscription refund not booked; the setup is tried again later");
                    retry_later(st, sub).await?;
                    return Err(e);
                }
            }
            end_setup(st, sub, &e.message()).await?;
            return Err(e);
        }
    };
    let done = sqlx::query("UPDATE subscriptions SET status = 'active', setup = FALSE, setup_until = NULL, deployment_id = $2, cloned_strategy_id = $3, failure = NULL WHERE id = $1 AND setup")
        .bind(sub)
        .bind(dep)
        .bind(cloned)
        .execute(&st.pool)
        .await?
        .rows_affected();
    sqlx::query("UPDATE listings SET subscribers = (SELECT count(*) FROM subscriptions WHERE listing_id = $1 AND status = 'active') WHERE id = $1").bind(listing).execute(&st.pool).await?;
    if done > 0 {
        audit(&st.pool, &tenant, &format!("user:{}", u.id), "subscription.create", &format!("subscription:{sub}"), json!({"listing": listing, "mode": mode, "amount": amount.to_string()})).await;
    }
    outcome(st, sub, false).await
}

/// Janitor: finishes subscriptions whose setup was interrupted (a lost answer nobody retried, a restart, a payment
/// the wallet didn't confirm). Returns how many it worked on.
pub async fn finish_setups(st: &AppState) -> anyhow::Result<usize> {
    let ids: Vec<i64> = sqlx::query_scalar(
        "UPDATE subscriptions SET setup_until = now() + make_interval(secs => $1)
         WHERE id IN (SELECT id FROM subscriptions WHERE setup AND (setup_until IS NULL OR setup_until <= now()) ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED)
         RETURNING id",
    )
    .bind(SETUP_LEASE_SECS)
    .fetch_all(&st.pool)
    .await?;
    for id in &ids {
        match finish(st, *id).await {
            Ok(_) => tracing::info!(sub = id, "interrupted subscription setup finished"),
            Err(e) => tracing::warn!(sub = id, error = %e.message(), "interrupted subscription setup not finished"),
        }
    }
    Ok(ids.len())
}

pub async fn subscriptions(State(st): State<AppState>, u: User) -> Res {
    let rows = sqlx::query(
        "SELECT s.*, l.title, l.author_name, l.symbol, l.timeframe, d.status AS dep_status FROM subscriptions s JOIN listings l ON l.id = s.listing_id LEFT JOIN deployments d ON d.id = s.deployment_id
         WHERE s.tenant_id = $1 AND s.user_id = $2 ORDER BY s.id DESC",
    )
    .bind(&u.tenant)
    .bind(u.id)
    .fetch_all(&st.pool)
    .await?;
    Ok(Json(json!({"items": rows.iter().map(|r| json!({
        "id": r.get::<i64, _>("id"), "listingId": r.get::<i64, _>("listing_id"), "title": r.get::<String, _>("title"), "author": r.get::<String, _>("author_name"),
        "symbol": r.get::<String, _>("symbol"), "timeframe": r.get::<String, _>("timeframe"), "mode": r.get::<String, _>("mode"), "status": r.get::<String, _>("status"),
        "login": r.get::<Option<i64>, _>("login"), "deploymentId": r.get::<Option<i64>, _>("deployment_id"), "deploymentStatus": r.get::<Option<String>, _>("dep_status"),
        "clonedStrategyId": r.get::<Option<i64>, _>("cloned_strategy_id"), "price": r.get::<Decimal, _>("price").to_f64(), "autoRenew": r.get::<bool, _>("auto_renew"),
        "periodEnd": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("period_end"), "createdAt": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"),
        "setup": r.get::<bool, _>("setup"),
    })).collect::<Vec<_>>()})))
}

pub async fn cancel(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> Res {
    let r = sqlx::query("SELECT status, price, deployment_id, listing_id FROM subscriptions WHERE id = $1 AND tenant_id = $2 AND user_id = $3").bind(id).bind(&u.tenant).bind(u.id).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::not_found("Subscription"))?;
    if r.get::<String, _>("status") != "active" {
        return Err(ApiError::conflict("inactive", "This subscription is not active."));
    }
    let paid = r.get::<Decimal, _>("price") > Decimal::ZERO;
    if paid {
        // paid: runs until the end of the period, no renewal
        sqlx::query("UPDATE subscriptions SET auto_renew = FALSE, cancelled_at = now() WHERE id = $1").bind(id).execute(&st.pool).await?;
    } else {
        sqlx::query("UPDATE subscriptions SET status = 'cancelled', auto_renew = FALSE, cancelled_at = now() WHERE id = $1").bind(id).execute(&st.pool).await?;
        if let Some(d) = r.get::<Option<i64>, _>("deployment_id") {
            crate::api::deployments::stop(&st, d, "stopped", "subscription cancelled", false).await?;
        }
        sqlx::query("UPDATE listings SET subscribers = (SELECT count(*) FROM subscriptions WHERE listing_id = $1 AND status = 'active') WHERE id = $1").bind(r.get::<i64, _>("listing_id")).execute(&st.pool).await?;
    }
    audit(&st.pool, &u.tenant, &format!("user:{}", u.id), "subscription.cancel", &format!("subscription:{id}"), json!({})).await;
    Ok(Json(json!({"status": if paid { "cancels at period end" } else { "cancelled" }})))
}

pub async fn review(State(st): State<AppState>, u: User, Path(id): Path<i64>, Body(v): Body<Value>) -> Res {
    // a subscription that ran (its copy started or its clone was made), not one whose setup didn't go through
    let subscribed: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM subscriptions WHERE listing_id = $1 AND user_id = $2 AND status IN ('active','cancelled','expired') AND (deployment_id IS NOT NULL OR cloned_strategy_id IS NOT NULL)",
    )
    .bind(id)
    .bind(u.id)
    .fetch_one(&st.pool)
    .await?;
    if subscribed == 0 {
        return Err(ApiError::Forbidden("Only subscribers can review a strategy.".into()));
    }
    let rating = i(&v, "rating").filter(|r| (1..=5).contains(r)).ok_or_else(|| ApiError::validation("rating", "Rate from 1 to 5."))?;
    let comment = s(&v, "comment").unwrap_or("").chars().take(1000).collect::<String>();
    sqlx::query("INSERT INTO reviews (tenant_id, listing_id, user_id, user_name, rating, comment) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (listing_id, user_id) DO UPDATE SET rating = $5, comment = $6, created_at = now()")
        .bind(&u.tenant)
        .bind(id)
        .bind(u.id)
        .bind(&u.name)
        .bind(rating as i32)
        .bind(&comment)
        .execute(&st.pool)
        .await?;
    sqlx::query("UPDATE listings SET rating_avg = COALESCE((SELECT avg(rating) FROM reviews WHERE listing_id = $1 AND status = 'visible'), 0), rating_count = (SELECT count(*) FROM reviews WHERE listing_id = $1 AND status = 'visible') WHERE id = $1")
        .bind(id)
        .execute(&st.pool)
        .await?;
    Ok(Json(json!({"status": "ok"})))
}

/// The author's listings, subscribers and earnings.
pub async fn mine(State(st): State<AppState>, u: User) -> Res {
    let rows = sqlx::query("SELECT * FROM listings WHERE tenant_id = $1 AND author_user_id = $2 ORDER BY id DESC").bind(&u.tenant).bind(u.id).fetch_all(&st.pool).await?;
    let earn = sqlx::query(
        "SELECT COALESCE(sum(p.author_amount), 0)::float8 AS earned, COALESCE(sum(p.platform_fee), 0)::float8 AS fees, count(*) AS payments FROM subscription_payments p JOIN subscriptions s ON s.id = p.subscription_id JOIN listings l ON l.id = s.listing_id WHERE l.author_user_id = $1 AND l.tenant_id = $2 AND p.status = 'completed'",
    )
    .bind(u.id)
    .bind(&u.tenant)
    .fetch_one(&st.pool)
    .await?;
    Ok(Json(json!({"items": rows.iter().map(listing_view).collect::<Vec<_>>(), "earned": earn.get::<f64, _>("earned"), "platformFees": earn.get::<f64, _>("fees"), "payments": earn.get::<i64, _>("payments")})))
}

/// How long past the period end a renewal payment the wallet didn't confirm is tried again (the copy keeps running
/// meanwhile) before the subscription goes `past_due` like a refused one.
const RENEWAL_GRACE_HOURS: i64 = 24;

/// Renews due paid subscriptions (charges the new period) and expires cancelled ones at the period end, as of `now`.
/// A renewal payment the wallet didn't confirm is tried again on the next pass with the same transfer (never a
/// second one) for up to `RENEWAL_GRACE_HOURS`; a refused one sets `past_due` and stops the copy. Returns how many
/// subscriptions were due.
pub async fn renew_due(st: &AppState, now: DateTime<Utc>) -> usize {
    let due = sqlx::query(
        "SELECT s.id, s.tenant_id, s.user_id, s.auto_renew, s.period_end, s.deployment_id, s.request, l.price_monthly, l.author_user_id, l.title, l.status AS lstatus, s.listing_id
         FROM subscriptions s JOIN listings l ON l.id = s.listing_id WHERE s.status = 'active' AND s.period_end IS NOT NULL AND s.period_end <= $1",
    )
    .bind(now)
    .fetch_all(&st.pool)
    .await
    .unwrap_or_default();
    for r in &due {
        let (sub, tenant): (i64, String) = (r.get("id"), r.get("tenant_id"));
        let renew = r.get::<bool, _>("auto_renew") && r.get::<String, _>("lstatus") == "approved";
        let pe: DateTime<Utc> = r.get("period_end");
        if renew {
            // booked with the title the subscription was taken under: the same transfer on every try of a period
            let req: Value = r.get("request");
            let title = req.get("title").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| r.get("title"));
            match charge(st, &tenant, sub, r.get("user_id"), r.get("author_user_id"), r.get("price_monthly"), pe, &title).await {
                Ok(()) => {
                    let _ = sqlx::query("UPDATE subscriptions SET period_start = $2, period_end = $3, price = $4 WHERE id = $1").bind(sub).bind(pe).bind(pe + chrono::Duration::days(30)).bind(r.get::<Decimal, _>("price_monthly")).execute(&st.pool).await;
                    continue;
                }
                Err(e) if e.code() == Some("payment_pending") && now - pe < chrono::Duration::hours(RENEWAL_GRACE_HOURS) => {
                    tracing::warn!(sub, "renewal payment not confirmed by the wallet; the same payment is tried again next pass");
                    continue;
                }
                Err(_) => {}
            }
        }
        let status = if renew { "past_due" } else { "expired" };
        let _ = sqlx::query("UPDATE subscriptions SET status = $2 WHERE id = $1").bind(sub).bind(status).execute(&st.pool).await;
        if let Some(d) = r.get::<Option<i64>, _>("deployment_id") {
            let _ = crate::api::deployments::stop(st, d, "stopped", &format!("subscription {status}"), false).await;
        }
        let _ = sqlx::query("UPDATE listings SET subscribers = (SELECT count(*) FROM subscriptions WHERE listing_id = $1 AND status = 'active') WHERE id = $1").bind(r.get::<i64, _>("listing_id")).execute(&st.pool).await;
    }
    due.len()
}

/// Renewal loop (every 5 minutes, `renew_due`) and the janitor that finishes interrupted subscription setups (every
/// minute, `finish_setups`).
pub fn spawn_renewals(st: AppState) {
    let janitor = st.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            if let Err(e) = finish_setups(&janitor).await {
                tracing::warn!(error = %e, "subscription setup janitor failed");
            }
        }
    });
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
            renew_due(&st, Utc::now()).await;
        }
    });
}
