package app.zday;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        // 只让开顶部和左右；底部恒为 0，页面铺到手势横条下面。
        // 键盘这里一概不理，让位由网页层做：在这层缩页面，键盘动画期间会露出一块空白。
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            view.setPadding(insets.left, insets.top, insets.right, 0);
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(content);
        followSystemColors();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        followSystemColors();
    }

    // 系统换深浅色时这个页面不重开（清单里写了 uiMode 自己管），底色和状态栏图标要自己换
    private void followSystemColors() {
        int page = ContextCompat.getColor(this, R.color.page_background);
        getWindow().getDecorView().setBackgroundColor(page);
        getBridge().getWebView().setBackgroundColor(page);
        int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        boolean isNight = night == Configuration.UI_MODE_NIGHT_YES;
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
            .setAppearanceLightStatusBars(!isNight);
    }
}
