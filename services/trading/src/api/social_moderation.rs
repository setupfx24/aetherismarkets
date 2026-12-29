//! Reporting and blocking of client-written content in copy trading: master profiles and announcements.
//! - Client Area: `POST masters/{id}/report`, `POST masters/{id}/block`, `GET blocks`. A blocked master is left
//!   out of the leaderboard, funds and MAM lists of that client, and its announcements are not shown or sent.
//!   Copying is not touched: a client who also follows the master stops that on the subscription.
//! - Back Office: `GET admin/reports`, `POST admin/reports/{id}/review` (take down or dismiss, with a note, audited).

use std::collections::HashSet;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::Row;

use super::social::{invite_ok, user};
use super::social_admin::{ROLES_SOCIAL_WRITE, note};
use super::{ApiError, ApiResult, AppState, Body, Ctx, StaffCtx};
use crate::social::Master;

const REASONS: &[&str] = &["spam", "misleading", "abusive", "other"];
const REPORTS_PER_DAY: i64 = 20;

/// The masters `user` blocked (empty for a signed-out read).
pub async fn blocked(st: &AppState, tenant: i64, user: Option<i64>) -> ApiResult<HashSet<i64>> {
    let Some(u) = user else { return Ok(HashSet::new()) };
    Ok(sqlx::query_scalar::<_, i64>("SELECT master_id FROM social_blocks WHERE tenant_id = $1 AND user_id = $2").bind(tenant).bind(u).fetch_all(&st.pool).await?.into_iter().collect())
}

/// The clients who blocked `master`.
pub async fn blockers(st: &AppState, master: &Master) -> ApiResult<HashSet<i64>> {
    Ok(sqlx::query_scalar::<_, i64>("SELECT user_id FROM social_blocks WHERE tenant_id = $1 AND master_id = $2").bind(master.tenant_id).bind(master.id).fetch_all(&st.pool).await?.into_iter().collect())
}

/// A master this client can see (an invite-only one needs its code, like the profile).
fn visible(st: &AppState, ctx: &Ctx, u: i64, id: i64, b: &Map<String, Value>) -> ApiResult<Master> {
    let m = st.social.reg.read().unwrap().masters.get(&id).cloned().filter(|m| m.tenant_id == ctx.tenant.tenant_id && m.live());
    m.filter(|m| invite_ok(st, m, Some(u), b.get("invite").and_then(Value::as_str))).ok_or_else(|| ApiError::NotFound("Master not found".into()))
}

/// `POST masters/{id}/report {reason, details?, announcementId?, invite?}`. A second report of the same item while
/// the first is open changes nothing.
pub async fn report(State(st): State<AppState>, ctx: Ctx, h: HeaderMap, Path(id): Path<i64>, Body(b): Body<Map<String, Value>>) -> ApiResult<Json<Value>> {
    let u = user(&h)?;
    let m = visible(&st, &ctx, u, id, &b)?;
    let reason = b.get("reason").and_then(Value::as_str).filter(|r| REASONS.contains(r)).ok_or(ApiError::Validation { field: "reason", message: "Choose a reason".into() })?;
    let details: String = b.get("details").and_then(Value::as_str).map(|s| s.trim().chars().take(1000).collect()).unwrap_or_default();
    let announcement = b.get("announcementId").and_then(Value::as_i64);
    let content = match announcement {
        Some(a) => {
            let r = sqlx::query("SELECT title, body FROM social_announcements WHERE id = $1 AND master_id = $2 AND removed_at IS NULL").bind(a).bind(m.id).fetch_optional(&st.pool).await?;
            let r = r.ok_or_else(|| ApiError::NotFound("Announcement not found".into()))?;
            format!("{}\n{}", r.get::<String, _>("title"), r.get::<String, _>("body"))
        }
        None => format!("{}\n{}\n{}", m.nickname, m.strategy, m.description),
    };
    let today: i64 = sqlx::query_scalar("SELECT count(*) FROM social_reports WHERE tenant_id = $1 AND user_id = $2 AND created_at > now() - interval '1 day'").bind(m.tenant_id).bind(u).fetch_one(&st.pool).await?;
    if today >= REPORTS_PER_DAY {
        return Err(ApiError::Conflict { code: "too_many", message: "You have sent many reports today. Please contact support.".into() });
    }
    sqlx::query("INSERT INTO social_reports (tenant_id, user_id, master_id, announcement_id, reason, details, content) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING")
        .bind(m.tenant_id)
        .bind(u)
        .bind(m.id)
        .bind(announcement)
        .bind(reason)
        .bind(&details)
        .bind(content.trim())
        .execute(&st.pool)
        .await?;
    Ok(Json(json!({"status": "ok"})))
}

/// `POST masters/{id}/block {blocked, invite?}`.
pub async fn block(State(st): State<AppState>, ctx: Ctx, h: HeaderMap, Path(id): Path<i64>, Body(b): Body<Map<String, Value>>) -> ApiResult<Json<Value>> {
    let u = user(&h)?;
    let on = b.get("blocked").and_then(Value::as_bool).ok_or(ApiError::Validation { field: "blocked", message: "blocked must be true or false".into() })?;
    if on {
        let m = visible(&st, &ctx, u, id, &b)?;
        if m.user_id == u {
            return Err(ApiError::Conflict { code: "own_profile", message: "This is your own profile".into() });
        }
        sqlx::query("INSERT INTO social_blocks (tenant_id, user_id, master_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING").bind(m.tenant_id).bind(u).bind(m.id).execute(&st.pool).await?;
    } else {
        // always possible, also after the master stopped or was suspended
        sqlx::query("DELETE FROM social_blocks WHERE tenant_id = $1 AND user_id = $2 AND master_id = $3").bind(ctx.tenant.tenant_id).bind(u).bind(id).execute(&st.pool).await?;
    }
    Ok(Json(json!({"blocked": on})))
}

/// `GET blocks` -> `{items: [{masterId, nickname, createdAt}]}`.
pub async fn blocks(State(st): State<AppState>, ctx: Ctx, h: HeaderMap) -> ApiResult<Json<Value>> {
    let u = user(&h)?;
    let rows = sqlx::query("SELECT b.master_id, b.created_at, m.nickname FROM social_blocks b JOIN social_masters m ON m.id = b.master_id WHERE b.tenant_id = $1 AND b.user_id = $2 ORDER BY b.created_at DESC")
        .bind(ctx.tenant.tenant_id)
        .bind(u)
        .fetch_all(&st.pool)
        .await?;
    let items: Vec<Value> = rows.iter().map(|r| json!({"masterId": r.get::<i64, _>("master_id"), "nickname": r.get::<String, _>("nickname"), "createdAt": r.get::<DateTime<Utc>, _>("created_at")})).collect();
    Ok(Json(json!({"items": items})))
}

/* ------------------------------------------------------------------ */
/* Back Office                                                         */
/* ------------------------------------------------------------------ */

#[derive(Deserialize)]
pub struct ReportsQ {
    pub status: Option<String>,
}

pub async fn admin_reports(State(st): State<AppState>, s: StaffCtx, Query(q): Query<ReportsQ>) -> ApiResult<Json<Value>> {
    let rows = sqlx::query(
        "SELECT r.*, m.nickname FROM social_reports r JOIN social_masters m ON m.id = r.master_id
         WHERE r.tenant_id = $1 AND ($2::text IS NULL OR r.status = $2) ORDER BY r.id DESC LIMIT 500",
    )
    .bind(s.ctx.tenant.tenant_id)
    .bind(q.status.as_deref().filter(|x| *x != "all"))
    .fetch_all(&st.pool)
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({"id": r.get::<i64, _>("id"), "userId": r.get::<i64, _>("user_id"), "masterId": r.get::<i64, _>("master_id"), "master": r.get::<String, _>("nickname"),
                   "announcementId": r.get::<Option<i64>, _>("announcement_id"), "reason": r.get::<String, _>("reason"), "details": r.get::<String, _>("details"),
                   "content": r.get::<String, _>("content"), "status": r.get::<String, _>("status"), "note": r.get::<Option<String>, _>("review_note"),
                   "reviewedBy": r.get::<Option<String>, _>("reviewed_by"), "reviewedAt": r.get::<Option<DateTime<Utc>>, _>("reviewed_at"), "createdAt": r.get::<DateTime<Utc>, _>("created_at")})
        })
        .collect();
    let open: i64 = sqlx::query_scalar("SELECT count(*) FROM social_reports WHERE tenant_id = $1 AND status = 'open'").bind(s.ctx.tenant.tenant_id).fetch_one(&st.pool).await?;
    Ok(Json(json!({"items": items, "open": open})))
}

/// `POST admin/reports/{id}/review {decision: "remove"|"dismiss", note}`. Remove takes the announcement down, or
/// clears the profile's description and hides the master from the lists. Closes every open report of the same item.
pub async fn admin_review(State(st): State<AppState>, s: StaffCtx, Path(id): Path<i64>, Body(b): Body<Map<String, Value>>) -> ApiResult<Json<Value>> {
    s.require(ROLES_SOCIAL_WRITE)?;
    let n = note(&b)?;
    let tenant = s.ctx.tenant.tenant_id;
    let r = sqlx::query("SELECT master_id, announcement_id, status FROM social_reports WHERE id = $1 AND tenant_id = $2").bind(id).bind(tenant).fetch_optional(&st.pool).await?.ok_or_else(|| ApiError::NotFound("Report not found".into()))?;
    if r.get::<String, _>("status") != "open" {
        return Err(ApiError::Conflict { code: "report_status", message: "This report is already closed".into() });
    }
    let (master_id, announcement): (i64, Option<i64>) = (r.get("master_id"), r.get("announcement_id"));
    let status = match b.get("decision").and_then(Value::as_str) {
        Some("remove") => "removed",
        Some("dismiss") => "dismissed",
        _ => return Err(ApiError::Validation { field: "decision", message: "decision must be remove or dismiss".into() }),
    };
    if status == "removed" {
        match announcement {
            Some(a) => {
                sqlx::query("UPDATE social_announcements SET removed_at = COALESCE(removed_at, now()) WHERE id = $1 AND tenant_id = $2").bind(a).bind(tenant).execute(&st.pool).await?;
            }
            None => {
                let mut m = st.social.reg.read().unwrap().masters.get(&master_id).cloned().ok_or_else(|| ApiError::NotFound("Master not found".into()))?;
                m.description = String::new();
                m.hidden = true;
                st.social.save_master(&m).await?;
            }
        }
    }
    let closed = sqlx::query("UPDATE social_reports SET status = $4, review_note = $5, reviewed_by = $6, reviewed_at = now() WHERE tenant_id = $1 AND master_id = $2 AND announcement_id IS NOT DISTINCT FROM $3 AND status = 'open'")
        .bind(tenant)
        .bind(master_id)
        .bind(announcement)
        .bind(status)
        .bind(&n)
        .bind(&s.staff.name)
        .execute(&st.pool)
        .await?
        .rows_affected();
    let action = if status == "removed" { "social.report.remove" } else { "social.report.dismiss" };
    let a = st.social.audit(tenant, &s.staff, action, None, &format!("master:{master_id}"), None, Some(json!({"reportId": id, "announcementId": announcement, "reportsClosed": closed})), &n).await;
    Ok(Json(json!({"status": status, "closed": closed, "audit": [a]})))
}
