use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct SteamProfile {
    pub name: String,
    pub avatar: Option<String>,
}

fn is_valid_steam_id(steam_id: &str) -> bool {
    !steam_id.is_empty() && steam_id.len() <= 20 && steam_id.bytes().all(|b| b.is_ascii_digit())
}

async fn fetch_profile_xml(http: &reqwest::Client, steam_id: &str) -> Option<String> {
    if !is_valid_steam_id(steam_id) {
        return None;
    }
    let url = format!("https://steamcommunity.com/profiles/{steam_id}?xml=1");
    http.get(url).send().await.ok()?.text().await.ok()
}

pub async fn fetch_avatar_url(http: &reqwest::Client, steam_id: &str) -> Option<String> {
    let text = fetch_profile_xml(http, steam_id).await?;
    extract_cdata_tag(&text, "avatarFull")
}

pub async fn fetch_profile(http: &reqwest::Client, steam_id: &str) -> Option<SteamProfile> {
    let text = fetch_profile_xml(http, steam_id).await?;
    Some(SteamProfile {
        name: extract_cdata_tag(&text, "steamID")?,
        avatar: extract_cdata_tag(&text, "avatarFull"),
    })
}

fn extract_cdata_tag(xml: &str, tag: &str) -> Option<String> {
    let start_tag = format!("<{tag}><![CDATA[");
    let end_tag = format!("]]></{tag}>");
    let start = xml.find(&start_tag)? + start_tag.len();
    let end = xml[start..].find(&end_tag)? + start;
    Some(xml[start..end].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><profile>
	<steamID64>76561198218218563</steamID64>
	<steamID><![CDATA[BergNetworks]]></steamID>
	<avatarIcon><![CDATA[https://avatars.fastly.steamstatic.com/abc.jpg]]></avatarIcon>
	<avatarMedium><![CDATA[https://avatars.fastly.steamstatic.com/abc_medium.jpg]]></avatarMedium>
	<avatarFull><![CDATA[https://avatars.fastly.steamstatic.com/abc_full.jpg]]></avatarFull>
</profile>"#;

    #[test]
    fn extracts_avatar_from_real_shaped_xml() {
        assert_eq!(
            extract_cdata_tag(SAMPLE_XML, "avatarFull"),
            Some("https://avatars.fastly.steamstatic.com/abc_full.jpg".to_string())
        );
    }

    #[test]
    fn extracts_name_from_real_shaped_xml() {
        assert_eq!(
            extract_cdata_tag(SAMPLE_XML, "steamID"),
            Some("BergNetworks".to_string())
        );
    }

    #[test]
    fn returns_none_when_missing() {
        assert_eq!(extract_cdata_tag("<profile></profile>", "avatarFull"), None);
    }
}
