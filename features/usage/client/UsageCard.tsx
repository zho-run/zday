import { hiddenPartsSetting } from "#core/settings.ts";
import { useSetting } from "#foundation/client/settings.ts";

export function UsageCard() {
  // 月报存在随手存里；随手存收起来时，不能还说「会出现在」那里
  const isClipHidden = "clip" in useSetting(hiddenPartsSetting);
  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">使用月报</h2>
      <p className="settings-status">
        {isClipHidden
          ? "每月 1 日起，上个月的月报会存进「随手存」。它现在收起来了，在下面「功能」里打开才看得到。"
          : "每月 1 日起，上个月的月报会出现在「随手存」里：各个功能用了几次，哪些快要藏起来了。"}
      </p>
      <p className="settings-status">
        长时间不用的会先藏起来，记过的东西都还在。想要回来，在这一页的「功能」里打开。
      </p>
    </section>
  );
}
