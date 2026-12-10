use crate::models::Pool;

/// Resolve target `pool_id` using manual lock, explicit request, tag rules, keyword rules, or Inbox fallback.
pub fn resolve_pool_id(
    pools: &[Pool],
    title: &str,
    tags: &[String],
    requested_pool: Option<&str>,
    manual_pool: bool,
    existing_pool_id: Option<&str>,
) -> Option<String> {
    if pools.is_empty() {
        return None;
    }

    // 1. If manual_pool is locked, honor requested_pool (if valid) or keep existing_pool_id (if valid).
    if manual_pool {
        if let Some(req) = requested_pool {
            if let Some(p) = find_pool_by_id_or_name(pools, req) {
                return Some(p.id.clone());
            }
        }
        if let Some(existing) = existing_pool_id {
            if pools.iter().any(|p| p.id == existing) {
                return Some(existing.to_string());
            }
        }
    }

    // 2. If explicitly requested pool matches ID or Name (e.g. from AI/UI), use it.
    if let Some(req) = requested_pool {
        if let Some(p) = find_pool_by_id_or_name(pools, req) {
            return Some(p.id.clone());
        }
    }

    // 3. Auto-match by tags (exact case-insensitive match against pool.match_tags or pool.name).
    let norm_tags: Vec<String> = tags
        .iter()
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();

    if !norm_tags.is_empty() {
        for pool in pools {
            let pool_name_lc = pool.name.to_lowercase();
            let pool_id_lc = pool.id.to_lowercase();
            for tag in &norm_tags {
                if tag == &pool_name_lc || tag == &pool_id_lc {
                    return Some(pool.id.clone());
                }
                if pool
                    .match_tags
                    .iter()
                    .any(|mt| mt.trim().trim_start_matches('#').to_lowercase() == *tag)
                {
                    return Some(pool.id.clone());
                }
            }
        }
    }

    // 4. Auto-match by keywords in title.
    let title_lc = title.to_lowercase();
    if !title_lc.is_empty() {
        for pool in pools {
            if pool
                .match_keywords
                .iter()
                .filter(|kw| !kw.trim().is_empty())
                .any(|kw| title_lc.contains(&kw.trim().to_lowercase()))
            {
                return Some(pool.id.clone());
            }
        }
    }

    // 5. Fallback to Inbox or last pool.
    if let Some(inbox) = pools
        .iter()
        .find(|p| p.id.eq_ignore_ascii_case("inbox") || p.name.eq_ignore_ascii_case("inbox"))
    {
        return Some(inbox.id.clone());
    }
    pools.last().map(|p| p.id.clone())
}

fn find_pool_by_id_or_name<'a>(pools: &'a [Pool], query: &str) -> Option<&'a Pool> {
    let q = query.trim().trim_start_matches('#').to_lowercase();
    if q.is_empty() {
        return None;
    }
    pools
        .iter()
        .find(|p| p.id.to_lowercase() == q || p.name.to_lowercase() == q)
}
