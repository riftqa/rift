package com.example.demoshop;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Minimal native Android fixture mirroring examples/demo-shop's HTML app
 * (login -> product list -> checkout -> confirmation) for real-device
 * validation of the Phase 5 mobile recipes.
 *
 * The recipes use web-style hyphenated test ids/containers ("login-form",
 * "login-submit", ...). Android resource ids cannot contain hyphens, so
 * each view reports the same fully-qualified `com.example.demoshop:id/...`
 * spelling an Android resource id would have through its accessibility
 * delegate. The screen still consists of ordinary native widgets
 * (TextView, EditText, Button, LinearLayout) with real text/click behavior.
 */
public class MainActivity extends Activity {
  private static final String PKG = "com.example.demoshop";
  private static final String DEMO_USER = "demo-user";
  private static final String DEMO_PASS = "demo-pass";

  private enum Screen { LOGIN, HOME, CHECKOUT, CONFIRMATION, ORDERS }

  private Screen screen = Screen.LOGIN;
  private String sessionUser = "";
  private String loginError;
  private int cartCount = 0;
  private int ordersCount = 1;
  private String lastAdded = "";
  private String footerNote;
  private String orderId = "";
  private String orderStatus = "";

  private LinearLayout root;
  private EditText usernameInput;
  private EditText passwordInput;

  private int dp(int value) {
    return Math.round(value * getResources().getDisplayMetrics().density);
  }

  private <T extends View> T withId(T view, String testId) {
    final String resourceName = PKG + ":id/" + testId;
    view.setAccessibilityDelegate(new View.AccessibilityDelegate() {
      @Override
      public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(host, info);
        info.setViewIdResourceName(resourceName);
      }
    });
    return view;
  }

  private TextView text(String value, String testId, float sizeSp) {
    TextView view = new TextView(this);
    view.setText(value);
    view.setTextSize(sizeSp);
    if (testId != null) withId(view, testId);
    return view;
  }

  private Button button(String label, String testId, View.OnClickListener listener) {
    Button view = new Button(this);
    view.setText(label);
    if (testId != null) withId(view, testId);
    view.setOnClickListener(listener);
    return view;
  }

  private EditText edit(String hint, String testId, boolean password) {
    EditText view = new EditText(this);
    view.setHint(hint);
    view.setSingleLine(true);
    int inputType = InputType.TYPE_CLASS_TEXT;
    if (password) inputType |= InputType.TYPE_TEXT_VARIATION_PASSWORD;
    view.setInputType(inputType);
    if (testId != null) withId(view, testId);
    return view;
  }

  private LinearLayout container(String testId) {
    LinearLayout view = new LinearLayout(this);
    view.setOrientation(LinearLayout.VERTICAL);
    view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
    if (testId != null) withId(view, testId);
    return view;
  }

  private void add(View child, float bottomDp) {
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT);
    lp.bottomMargin = dp((int) bottomDp);
    root.addView(child, lp);
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setPadding(dp(16), dp(12), dp(16), dp(12));
    setContentView(root);
    render();
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    resetState();
  }

  private void resetState() {
    screen = Screen.LOGIN;
    sessionUser = "";
    loginError = null;
    cartCount = 0;
    ordersCount = 1;
    lastAdded = "";
    footerNote = null;
    orderId = "";
    orderStatus = "";
    usernameInput = null;
    passwordInput = null;
    render();
  }

  private void attemptLogin() {
    String user = usernameInput == null ? "" : usernameInput.getText().toString();
    String pass = passwordInput == null ? "" : passwordInput.getText().toString();
    if (DEMO_USER.equals(user) && DEMO_PASS.equals(pass)) {
      sessionUser = DEMO_USER;
      loginError = null;
      cartCount = 0;
      ordersCount = 1;
      lastAdded = "";
      screen = Screen.HOME;
    } else {
      loginError = "用户名或密码错误";
    }
    render();
  }

  private void render() {
    root.removeAllViews();
    if (screen != Screen.LOGIN && !sessionUser.isEmpty()) {
      add(text(sessionUser, "session-user", 14), 4);
    }
    switch (screen) {
      case LOGIN:
        renderLogin();
        break;
      case HOME:
        renderHome();
        break;
      case CHECKOUT:
        renderCheckout();
        break;
      case CONFIRMATION:
        renderConfirmation();
        break;
      case ORDERS:
        renderOrders();
        break;
      default:
        break;
    }
  }

  private void renderLogin() {
    add(text("登录", "login-heading", 24), 8);

    LinearLayout form = container("login-form");
    usernameInput = edit("用户名", "username", false);
    // Flyme blocks screen capture once a password-variation EditText is
    // typed (screencap returns empty), which breaks screenshot evidence.
    // The fixture still fills the 密码 field from the demo-password
    // secret but keeps it a plain text field so evidence capture works.
    passwordInput = edit("密码", "password", false);
    form.addView(usernameInput);
    form.addView(passwordInput);
    form.addView(button("登录", "login-submit", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        attemptLogin();
      }
    }));
    add(form, 8);

    if (loginError != null) {
      add(text(loginError, "login-error", 14), 4);
    }
  }

  private void renderHome() {
    add(text("商品列表", "home-heading", 22), 8);

    LinearLayout apple = container("product-apple");
    apple.addView(text("苹果", "title-apple", 18));
    apple.addView(button("加入购物车", "add-apple", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        cartCount += 1;
        lastAdded = "苹果";
        render();
      }
    }));
    add(apple, 8);

    LinearLayout banana = container("product-banana");
    banana.addView(text("香蕉", "title-banana", 18));
    banana.addView(button("加入购物车", "add-banana", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        cartCount += 1;
        lastAdded = "香蕉";
        render();
      }
    }));
    add(banana, 8);

    LinearLayout summary = new LinearLayout(this);
    summary.setOrientation(LinearLayout.HORIZONTAL);
    summary.addView(text("购物车商品数：", null, 14));
    summary.addView(text(String.valueOf(cartCount), "cart-count", 16));
    if (!lastAdded.isEmpty()) {
      summary.addView(text("  最后加入：", null, 14));
      summary.addView(text(lastAdded, "last-added", 16));
    }
    add(summary, 6);

    add(button("去结算", "go-checkout", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        if (cartCount > 0) {
          screen = Screen.CHECKOUT;
          render();
        }
      }
    }), 4);

    add(button("我的订单", "my-orders", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        screen = Screen.ORDERS;
        render();
      }
    }), 4);
  }

  private void renderCheckout() {
    add(text("确认订单", "checkout-heading", 22), 8);

    LinearLayout summary = container("order-summary");
    summary.addView(text("订单汇总", "order-summary-heading", 18));
    summary.addView(text("商品数：", null, 14));
    summary.addView(text(String.valueOf(cartCount), "summary-count", 16));
    summary.addView(button("提交订单", "checkout-submit", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        ordersCount += 1;
        orderId = "ORD-20261219-001";
        orderStatus = "待支付";
        screen = Screen.CONFIRMATION;
        render();
      }
    }));
    add(summary, 8);

    LinearLayout footer = container("checkout-footer");
    footer.addView(button("提交订单", "footer-submit", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        footerNote = "请在订单汇总区域确认提交";
        render();
      }
    }));
    if (footerNote != null) {
      footer.addView(text(footerNote, "footer-note", 14));
    }
    add(footer, 8);
  }

  private void renderConfirmation() {
    add(text("订单已创建", "confirmation-heading", 22), 8);
    add(text("订单号：", null, 14), 2);
    add(text(orderId, "order-id", 16), 6);
    add(text("订单状态：", null, 14), 2);
    add(text(orderStatus, "order-status", 16), 6);
    add(button("查看订单", "view-orders", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        screen = Screen.ORDERS;
        render();
      }
    }), 4);
  }

  private void renderOrders() {
    add(text("我的订单", "orders-heading", 22), 8);
    add(text("订单数：", null, 14), 2);
    add(text(String.valueOf(ordersCount), "orders-count", 16), 6);
    add(text("ORD-HISTORY-001 待支付", "order-history-item", 15), 6);
    add(button("查看订单详情", "order-detail-btn", new View.OnClickListener() {
      @Override
      public void onClick(View v) {
        // The Android fixture covers Phase 5 recipes; exploration fixtures
        // (refund/real-pay) stay web-only.
      }
    }), 4);
  }
}
