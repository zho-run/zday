import Capacitor
import UIKit

final class MainViewController: CAPBridgeViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        KeyboardAccessoryRemover.apply()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // viewDidLoad 时 WebKit 的类可能还没注册
        KeyboardAccessoryRemover.apply()
    }

    /// 页面是深色底，默认的黑字状态栏看不见。
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}
