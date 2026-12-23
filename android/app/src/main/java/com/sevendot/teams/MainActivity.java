package com.sevendot.teams;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Shows the 7DOT Teams website full screen, and does the few things a web page can't do alone on a phone. */
public class MainActivity extends Activity {
    private static final int PICK_FILES = 1;
    private static final Pattern FILE_NAME = Pattern.compile("filename\\*=UTF-8''([^;]+)", Pattern.CASE_INSENSITIVE);

    private Uri home;
    private WebView web;
    private View offline;
    private boolean failed;
    private ValueCallback<Uri[]> picking;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        home = Uri.parse(getString(R.string.address));

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chooser());
        web.setDownloadListener((url, agent, disposition, type, size) -> download(Uri.parse(url), agent, disposition));

        offline = offlineScreen();
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.pine));
        root.addView(web);
        root.addView(offline);
        // Newer phones draw apps behind the clock, the gesture bar and the keyboard. Keep the page clear of them.
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            }
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);

        if (saved == null || web.restoreState(saved) == null) web.loadUrl(home.toString());
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush(); // Stay signed in if the phone closes the app.
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private boolean isOurs(Uri url) {
        return home.getScheme().equalsIgnoreCase(url.getScheme()) && home.getEncodedAuthority().equalsIgnoreCase(url.getEncodedAuthority());
    }

    private void say(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    private class Pages extends WebViewClient {
        /** Only our own pages open here. Google Meet and anything else opens in its own app or the browser. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (isOurs(url)) return false;
            String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase(Locale.ROOT);
            if (scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel")) {
                try {
                    startActivity(new Intent(scheme.equals("tel") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException e) {
                    say(getString(R.string.no_app));
                }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            failed = true;
            offline.setVisibility(View.VISIBLE);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!failed) offline.setVisibility(View.GONE);
        }

        /** The phone ran out of memory and closed the page. Start it again instead of crashing. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }

    private class Chooser extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = callback;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(pick, PICK_FILES);
            } catch (ActivityNotFoundException e) {
                picking = null;
                say(getString(R.string.no_app));
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != PICK_FILES || picking == null) return;
        Uri[] files = null;
        if (result == RESULT_OK && data != null) {
            ClipData several = data.getClipData();
            if (several != null) {
                files = new Uri[several.getItemCount()];
                for (int i = 0; i < files.length; i++) files[i] = several.getItemAt(i).getUri();
            } else if (data.getData() != null) {
                files = new Uri[] { data.getData() };
            }
        }
        picking.onReceiveValue(files); // Always answer, or the page can't open the chooser again.
        picking = null;
    }

    /** Saves a document to the phone's Downloads folder. */
    private void download(Uri url, String agent, String disposition) {
        if (!isOurs(url)) return; // The sign-in cookie below must never go to another site.
        Matcher match = FILE_NAME.matcher(disposition == null ? "" : disposition);
        String name = (match.find() ? Uri.decode(match.group(1)) : "document").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        int dot = name.lastIndexOf('.');
        String type = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
        try {
            DownloadManager.Request request = new DownloadManager.Request(url)
                .setTitle(name)
                .setMimeType(type == null ? "application/octet-stream" : type)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                .addRequestHeader("User-Agent", agent);
            String cookie = CookieManager.getInstance().getCookie(url.toString());
            if (cookie != null) request.addRequestHeader("Cookie", cookie);
            getSystemService(DownloadManager.class).enqueue(request);
            say(getString(R.string.downloading, name));
        } catch (RuntimeException e) {
            say(getString(R.string.download_failed));
        }
    }

    private View offlineScreen() {
        int space = Math.round(24 * getResources().getDisplayMetrics().density);
        TextView title = text(R.string.offline_title, 22);
        TextView body = text(R.string.offline_text, 16);
        body.setPadding(0, space / 3, 0, space);
        Button again = new Button(this);
        again.setText(R.string.try_again);
        again.setAllCaps(false);
        again.setOnClickListener(v -> { failed = false; web.reload(); });

        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setGravity(Gravity.CENTER);
        screen.setPadding(space, space, space, space);
        screen.setBackgroundColor(getColor(R.color.pine));
        screen.setClickable(true); // So taps don't reach the page behind.
        screen.addView(title);
        screen.addView(body);
        screen.addView(again, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        screen.setVisibility(View.GONE);
        return screen;
    }

    private TextView text(int words, int size) {
        TextView view = new TextView(this);
        view.setText(words);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER);
        return view;
    }
}
