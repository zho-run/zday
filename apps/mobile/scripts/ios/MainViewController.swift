import Capacitor
import UIKit

final class MainViewController: CAPBridgeViewController {
    /// 和网页的两套底色一样：启动瞬间、滚过头时露出的就是它。
    private static let pageColor = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x0e / 255, green: 0x13 / 255, blue: 0x20 / 255, alpha: 1)
            : UIColor(red: 0xee / 255, green: 0xf1 / 255, blue: 0xf6 / 255, alpha: 1)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.pageColor
        webView?.isOpaque = false
        webView?.backgroundColor = Self.pageColor
        webView?.scrollView.backgroundColor = Self.pageColor
        KeyboardAccessoryRemover.apply()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // viewDidLoad 时 WebKit 的类可能还没注册
        KeyboardAccessoryRemover.apply()
    }
}
