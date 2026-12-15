/*
 * Adapted from openNutrition (apps/nutrition/mobile/android/.../ScanActivity.java), AGPL-3.0, by
 * its authors; see NOTICE.md.
 */
package io.github.effcamp.forklift;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RectF;
import android.os.Bundle;
import android.util.Size;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.google.common.util.concurrent.ListenableFuture;
import zxingcpp.BarcodeReader;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The check-in code scanner's screen (CodeScannerPlugin): the back camera edge to edge, a frame to aim with, a way out.
 * The first code it reads ends it (RESULT_OK with the code and its format name); closing it is
 * RESULT_CANCELED; no camera or no permission is RESULT_CANCELED with EXTRA_ERROR.
 * The reader is zxing-cpp (io.github.zxing-cpp:android), open source and part of the app, with no
 * network code: the pictures never leave this screen and nothing about the scan leaves the phone.
 */
public class ScanActivity extends AppCompatActivity {

    static final String EXTRA_FORMATS = "formats";
    static final String EXTRA_VALUE = "value";
    static final String EXTRA_FORMAT = "format";
    static final String EXTRA_ERROR = "error";

    private final AtomicBoolean done = new AtomicBoolean(false);
    private ExecutorService analysisThread;
    private BarcodeReader scanner;
    private PreviewView preview;
    private boolean warned;

    private final ActivityResultLauncher<String> askForCamera = registerForActivityResult(
        new ActivityResultContracts.RequestPermission(),
        granted -> {
            if (granted) startCamera();
            else fail("camera permission denied");
        }
    );

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(ThemeColors.SCRIM);
        preview = new PreviewView(this);
        root.addView(preview, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(new Aim(this), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView close = new TextView(this);
        close.setText("✕");
        close.setTextColor(ThemeColors.ON_SCRIM);
        close.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        close.setGravity(Gravity.CENTER);
        close.setContentDescription(getString(android.R.string.cancel));
        close.setFocusable(true);
        close.setClickable(true);
        close.setOnClickListener(v -> finish());
        int side = dp(48);
        FrameLayout.LayoutParams closeAt = new FrameLayout.LayoutParams(side, side, Gravity.TOP | Gravity.START);
        root.addView(close, closeAt);
        // under the status bar and beside a cutout, wherever they are on this phone
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            closeAt.setMargins(bars.left + dp(8), bars.top + dp(8), bars.right + dp(8), 0);
            close.setLayoutParams(closeAt);
            return insets;
        });
        setContentView(root);

        String[] names = getIntent().getStringArrayExtra(EXTRA_FORMATS);
        if (names == null || names.length == 0) names = CodeScannerPlugin.ALL;
        Set<BarcodeReader.Format> formats = EnumSet.noneOf(BarcodeReader.Format.class);
        for (String n : names) formats.add(BarcodeReader.Format.valueOf(n));
        scanner = new BarcodeReader();
        scanner.getOptions().setFormats(formats);
        // a card held at an angle or upside down, a worn print, and one held close: a code that
        // fills the picture is only found in a smaller copy of it (off by default on Android)
        scanner.getOptions().setTryHarder(true);
        scanner.getOptions().setTryRotate(true);
        scanner.getOptions().setTryDownscale(true);
        analysisThread = Executors.newSingleThreadExecutor();

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera();
        else askForCamera.launch(Manifest.permission.CAMERA);
    }

    private void startCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(
            () -> {
                try {
                    ProcessCameraProvider provider = future.get();
                    Preview view = new Preview.Builder().build();
                    view.setSurfaceProvider(preview.getSurfaceProvider());
                    ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setResolutionSelector(
                            new ResolutionSelector.Builder()
                                .setResolutionStrategy(
                                    new ResolutionStrategy(new Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)
                                )
                                .build()
                        )
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();
                    analysis.setAnalyzer(analysisThread, this::read);
                    // the back camera; a device that only has another one (a tablet, a Chromebook) uses that
                    CameraSelector camera = provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)
                        ? CameraSelector.DEFAULT_BACK_CAMERA
                        : CameraSelector.DEFAULT_FRONT_CAMERA;
                    provider.unbindAll();
                    provider.bindToLifecycle(this, camera, view, analysis);
                } catch (Exception e) {
                    fail("camera not available");
                }
            },
            ContextCompat.getMainExecutor(this)
        );
    }

    private void read(ImageProxy frame) {
        try {
            if (done.get()) return;
            List<BarcodeReader.Result> codes = scanner.read(frame);
            for (BarcodeReader.Result code : codes) {
                String value = code.getText();
                if (value == null || value.isEmpty() || code.getError() != null) continue;
                if (done.compareAndSet(false, true)) {
                    Intent answer = new Intent();
                    answer.putExtra(EXTRA_VALUE, value);
                    answer.putExtra(EXTRA_FORMAT, code.getFormat().name());
                    runOnUiThread(() -> {
                        setResult(RESULT_OK, answer);
                        finish();
                    });
                }
                return;
            }
        } catch (Exception e) {
            // one unreadable picture: the next one comes
            if (!warned) {
                warned = true;
                android.util.Log.w("CodeScanner", "a camera picture could not be read", e);
            }
        } finally {
            // the next picture only once this one is read: closing the frame asks for it
            frame.close();
        }
    }

    private void fail(String error) {
        if (done.compareAndSet(false, true)) {
            setResult(RESULT_CANCELED, new Intent().putExtra(EXTRA_ERROR, error));
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (analysisThread != null) analysisThread.shutdown();
    }

    private int dp(float value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    /** Darkens the picture around a window in the middle and outlines the window: where to hold the barcode. */
    private static final class Aim extends View {

        private final Paint shade = new Paint();
        private final Paint hole = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF window = new RectF();
        private final float density;

        Aim(Context context) {
            super(context);
            density = context.getResources().getDisplayMetrics().density;
            setLayerType(LAYER_TYPE_HARDWARE, null);
            shade.setColor(0x99000000);
            hole.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.CLEAR));
            line.setStyle(Paint.Style.STROKE);
            line.setStrokeWidth(3 * density);
            line.setColor(ThemeColors.ACCENT);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float w = getWidth();
            float h = getHeight();
            // a barcode is wider than it is tall
            float windowW = Math.min(w, h) * 0.82f;
            float windowH = windowW * 0.56f;
            window.set((w - windowW) / 2, (h - windowH) / 2, (w + windowW) / 2, (h + windowH) / 2);
            float r = 18 * density;
            canvas.drawRect(0, 0, w, h, shade);
            canvas.drawRoundRect(window, r, r, hole);
            canvas.drawRoundRect(window, r, r, line);
        }
    }
}
