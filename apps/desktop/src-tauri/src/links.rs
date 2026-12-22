//! 页面要去别处时怎么办。

use tauri::Url;

#[derive(Debug, PartialEq, Eq)]
pub enum LinkTarget {
    /// 本程序自己的页面和页面自己生成的文件，留在窗口里。
    Stay,
    /// 网页和邮件链接，交给系统浏览器。
    Browser,
    /// 别的协议一律不理。链接来自同步的内容，交给系统打开等于让它启动本机程序。
    Refuse,
}

pub fn link_target(url: &Url, dev_server: Option<&Url>) -> LinkTarget {
    match url.scheme() {
        "blob" | "data" | "about" => LinkTarget::Stay,
        "http" | "https" => {
            let is_own = url.host_str() == Some("tauri.localhost")
                || dev_server.is_some_and(|dev| dev.origin() == url.origin());
            if is_own {
                LinkTarget::Stay
            } else {
                LinkTarget::Browser
            }
        }
        "mailto" => LinkTarget::Browser,
        _ => LinkTarget::Refuse,
    }
}

pub fn open_in_browser(url: &Url) {
    if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        eprintln!("链接没打开：{error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(url: &str, dev_server: Option<&str>) -> LinkTarget {
        let dev_server = dev_server.map(|dev| Url::parse(dev).unwrap());
        link_target(&Url::parse(url).unwrap(), dev_server.as_ref())
    }

    #[test]
    fn 外面的网页不许占掉外壳窗口() {
        assert_eq!(target("https://example.com/a", None), LinkTarget::Browser);
        assert_eq!(
            target("http://tauri.localhost.example.com/", None),
            LinkTarget::Browser
        );
        assert_eq!(target("http://localhost:3000/", None), LinkTarget::Browser);
        assert_eq!(target("mailto:a@example.com", None), LinkTarget::Browser);
    }

    #[test]
    fn 自己的页面和导出的文件不许被甩到浏览器() {
        assert_eq!(
            target("http://tauri.localhost/settings", None),
            LinkTarget::Stay
        );
        assert_eq!(
            target("blob:http://tauri.localhost/0f1e", None),
            LinkTarget::Stay
        );
        let dev = Some("http://127.0.0.1:5190/");
        assert_eq!(
            target("http://127.0.0.1:5190/settings", dev),
            LinkTarget::Stay
        );
        assert_eq!(target("http://127.0.0.1:3020/", dev), LinkTarget::Browser);
    }

    #[test]
    fn 链接里带的别的协议不许交给系统执行() {
        for url in [
            "file:///C:/Windows/System32/calc.exe",
            "ms-settings:privacy",
            "vscode://x",
        ] {
            assert_eq!(target(url, None), LinkTarget::Refuse, "{url}");
        }
    }
}
