package team.lastdream.hermes;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/** The browser owns login, cookies, OAuth redirects and the actual WebApp session. */
public final class MainActivity extends Activity {
    private static final int INK = 0xff20233c, MUTED = 0xff575e78, ACCENT = 0xff4842d6;
    private static final int PAPER = 0xfff6f7ff, WHITE = 0xffffffff;
    private final List<String> gateways = new ArrayList<>();
    private SharedPreferences prefs;
    private LinearLayout recent;
    private EditText address;
    private CheckBox remember;

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable background(int fill, int border) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(fill);
        bg.setCornerRadius(dp(16));
        if (border != 0) bg.setStroke(dp(1), border);
        return bg;
    }

    private TextView label(LinearLayout parent, int id, int size, int color, int gap, boolean bold) {
        TextView text = new TextView(this);
        text.setText(id);
        text.setTextSize(size);
        text.setTextColor(color);
        text.setPadding(0, dp(gap), 0, dp(6));
        if (bold) text.setTypeface(Typeface.DEFAULT_BOLD);
        parent.addView(text);
        return text;
    }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = getSharedPreferences("connections", MODE_PRIVATE);
        for (String s : prefs.getString("recent", "").split("\n")) {
            if (s.equals(GatewayAddress.normalize(s)) && gateways.size() < 5) gateways.add(s);
        }

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(PAPER);
        getWindow().setStatusBarColor(PAPER);
        getWindow().setNavigationBarColor(PAPER);
        scroll.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            int sides = Math.max(0, (v.getWidth() - dp(520)) / 2);
            v.setPadding(sides + insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    sides + insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(24), dp(40), dp(24), dp(32));
        scroll.addView(page);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ic_ld);
        icon.setBackground(background(WHITE, 0));
        icon.setClipToOutline(true);
        page.addView(icon, dp(74), dp(74));
        label(page, R.string.app_name, 17, ACCENT, 18, true);
        label(page, R.string.title, 27, INK, 0, true);
        label(page, R.string.privacy, 15, MUTED, 4, false);
        TextView caption = label(page, R.string.label, 15, INK, 26, true);
        address = new EditText(this);
        address.setId(android.R.id.edit);
        caption.setLabelFor(address.getId());
        address.setSingleLine(true);
        address.setHint(R.string.hint);
        address.setTextSize(16);
        address.setTextColor(INK);
        address.setHintTextColor(MUTED);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        address.setBackground(background(WHITE, 0xffbfc2e2));
        address.setPadding(dp(14), dp(16), dp(14), dp(16));
        address.setOnEditorActionListener((field, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            connect(field.getText().toString());
            return true;
        });
        page.addView(address);
        remember = new CheckBox(this);
        remember.setText(R.string.remember);
        remember.setTextColor(MUTED);
        remember.setMinHeight(dp(54));
        remember.setChecked(saved == null || saved.getBoolean("remember", true));
        page.addView(remember);
        Button connect = new Button(this);
        connect.setBackground(background(ACCENT, 0));
        connect.setText(R.string.connect);
        connect.setTextColor(WHITE);
        connect.setTextSize(17);
        connect.setMinHeight(dp(54));
        connect.setOnClickListener(v -> connect(address.getText().toString()));
        page.addView(connect);
        recent = new LinearLayout(this);
        recent.setOrientation(LinearLayout.VERTICAL);
        page.addView(recent);
        drawRecent();
        label(page, R.string.tailnet, 14, MUTED, 28, false);
        setContentView(scroll);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("remember", remember.isChecked());
    }

    private void drawRecent() {
        recent.removeAllViews();
        prefs.edit().putString("recent", String.join("\n", gateways)).apply();
        if (gateways.isEmpty()) return;
        label(recent, R.string.recent, 15, INK, 26, true);
        for (String url : gateways) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            TextView link = new TextView(this);
            link.setText(url.substring("https://".length(), url.length() - 1));
            link.setTextColor(ACCENT);
            link.setTextSize(16);
            link.setGravity(Gravity.CENTER_VERTICAL);
            link.setMinHeight(dp(50));
            link.setOnClickListener(v -> connect(url));
            row.addView(link, new LinearLayout.LayoutParams(0, -2, 1));
            Button forget = new Button(this, null, android.R.attr.borderlessButtonStyle);
            forget.setText(R.string.forget);
            forget.setContentDescription(getString(R.string.forget_a11y, url));
            forget.setTextColor(MUTED);
            forget.setOnClickListener(v -> {
                gateways.remove(url);
                drawRecent();
            });
            row.addView(forget);
            recent.addView(row);
        }
    }

    private void connect(String raw) {
        String url = GatewayAddress.normalize(raw);
        if (url == null) {
            address.setError(getString(R.string.error));
            address.requestFocus();
            return;
        }
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        open.addCategory(Intent.CATEGORY_BROWSABLE);
        // Resolve the default *browser*, not a target-domain app link handler.
        Intent generic = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.invalid/"));
        generic.addCategory(Intent.CATEGORY_BROWSABLE);
        PackageManager pm = getPackageManager();
        ResolveInfo handler = pm.resolveActivity(generic, PackageManager.MATCH_DEFAULT_ONLY);
        if (handler != null && handler.activityInfo != null && !"android".equals(handler.activityInfo.packageName)) {
            String browser = handler.activityInfo.packageName;
            open.setPackage(browser);
            Intent service = new Intent("android.support.customtabs.action.CustomTabsService").setPackage(browser);
            if (pm.resolveService(service, 0) != null) {
                Bundle extras = new Bundle();
                extras.putBinder("android.support.customtabs.extra.SESSION", null);
                extras.putInt("android.support.customtabs.extra.TOOLBAR_COLOR", ACCENT);
                open.putExtras(extras);
            }
        }
        try {
            startActivity(open);
        } catch (ActivityNotFoundException | SecurityException ex) {
            Toast.makeText(this, R.string.offline, Toast.LENGTH_LONG).show();
            return;
        }
        if (remember.isChecked()) {
            gateways.remove(url);
            gateways.add(0, url);
            if (gateways.size() > 5) gateways.remove(5);
            drawRecent();
        }
        address.setText("");
    }
}
