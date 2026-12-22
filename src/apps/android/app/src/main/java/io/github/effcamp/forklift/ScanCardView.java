package io.github.effcamp.forklift;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The card under the camera while a row of things is scanned (ScanActivity): what the last one was, what
 * can be done about it, how many there are, and the way out. The page writes all its words
 * (lib/put-away.ts, ScanCard in lib/scan.ts). It grows upwards, so the way out stays where the thumb is.
 */
final class ScanCardView extends LinearLayout {

    interface Pressed {
        void on(String id);
    }

    private final TextView title;
    private final TextView text;
    private final LinearLayout buttons;
    private final TextView tally;
    private final Pressed pressed;

    ScanCardView(Context context, String done, String hint, Pressed pressed, Runnable close) {
        super(context);
        this.pressed = pressed;
        setOrientation(VERTICAL);
        setClickable(true); // nothing under it takes the taps beside its buttons
        GradientDrawable back = new GradientDrawable();
        back.setColor(ThemeColors.SCRIM);
        back.setCornerRadii(new float[] { dp(20), dp(20), dp(20), dp(20), 0, 0, 0, 0 });
        setBackground(back);

        LinearLayout said = new LinearLayout(context);
        said.setOrientation(VERTICAL);
        said.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        title = words(20, 2);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setText(hint);
        text = words(16, 3);
        text.setVisibility(GONE);
        said.addView(title);
        said.addView(text);
        addView(said, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        buttons = new LinearLayout(context);
        buttons.setVisibility(GONE);
        LayoutParams buttonsAt = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        buttonsAt.topMargin = dp(10);
        addView(buttons, buttonsAt);

        LinearLayout end = new LinearLayout(context);
        end.setGravity(Gravity.CENTER_VERTICAL);
        tally = words(16, 2);
        end.addView(tally, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));
        end.addView(button(done, true, close));
        LayoutParams endAt = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        endAt.topMargin = dp(14);
        addView(end, endAt);
        setInsets(0, 0, 0);
    }

    void setInsets(int left, int right, int bottom) {
        setPadding(left + dp(20), dp(18), right + dp(20), bottom + dp(16));
    }

    /** `json`: a ScanCard. */
    void show(String json) {
        try {
            JSONObject card = new JSONObject(json);
            title.setText(card.optString("title"));
            text.setText(card.optString("text"));
            text.setVisibility(text.getText().length() == 0 ? GONE : VISIBLE);
            tally.setText(card.optString("tally"));
            JSONArray list = card.optJSONArray("buttons");
            int n = list == null ? 0 : list.length();
            buttons.removeAllViews();
            for (int i = 0; i < n; i++) {
                JSONObject b = list.getJSONObject(i);
                String id = b.getString("id");
                LayoutParams at = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
                at.setMarginEnd(dp(10));
                buttons.addView(button(b.getString("label"), false, () -> pressed.on(id)), at);
            }
            buttons.setVisibility(n == 0 ? GONE : VISIBLE);
        } catch (JSONException e) {
            android.util.Log.w("CodeScanner", "a card could not be shown", e);
        }
    }

    private TextView words(int sp, int lines) {
        TextView v = new TextView(getContext());
        v.setTextColor(ThemeColors.ON_SCRIM);
        v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        v.setMaxLines(lines);
        v.setEllipsize(TextUtils.TruncateAt.END);
        return v;
    }

    /** Filled with the accent, or only its words in it with a line around. */
    private TextView button(String label, boolean filled, Runnable run) {
        TextView v = words(16, 1);
        v.setText(label);
        v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setTextColor(filled ? ThemeColors.ON_ACCENT : ThemeColors.ACCENT);
        v.setGravity(Gravity.CENTER);
        v.setMinHeight(dp(48));
        v.setPadding(dp(filled ? 26 : 18), dp(6), dp(filled ? 26 : 18), dp(6));
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(24));
        if (filled) shape.setColor(ThemeColors.ACCENT);
        else {
            shape.setColor(ThemeColors.SCRIM);
            shape.setStroke(dp(1), ThemeColors.ACCENT);
        }
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(filled ? ThemeColors.ON_SCRIM : ThemeColors.ACCENT), shape, null));
        v.setFocusable(true);
        v.setClickable(true);
        v.setAccessibilityDelegate(
            new View.AccessibilityDelegate() {
                @Override
                public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                    super.onInitializeAccessibilityNodeInfo(host, info);
                    info.setClassName("android.widget.Button");
                }
            }
        );
        v.setOnClickListener(w -> run.run());
        return v;
    }

    private int dp(float value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }
}
