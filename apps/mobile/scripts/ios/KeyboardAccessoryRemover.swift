import ObjectiveC
import UIKit

/// 去掉键盘上方系统加的那条「上一个 / 下一个 / 完成」。输入法自己的候选词条去不掉。
///
/// 改的是 WebKit 私有类 WKContentView 的实现，而不是找到实例再换类：实例是用到才建的，
/// 时机稍早就静默不生效。
enum KeyboardAccessoryRemover {
    private static var isApplied = false

    /// 可以重复叫：WebKit 的类还没注册时什么也不做，下次再试。
    static func apply() {
        guard !isApplied, let contentView = NSClassFromString("WKContentView") else { return }
        let selector = sel_getUid("inputAccessoryView")
        let block: @convention(block) (AnyObject) -> UIView? = { _ in nil }
        let replacement = imp_implementationWithBlock(block)

        // 先试添加：它继承来的实现不能动，一改就改到了所有 UIResponder 头上
        if !class_addMethod(contentView, selector, replacement, "@@:") {
            guard let method = class_getInstanceMethod(contentView, selector) else { return }
            method_setImplementation(method, replacement)
        }
        isApplied = true
    }
}
