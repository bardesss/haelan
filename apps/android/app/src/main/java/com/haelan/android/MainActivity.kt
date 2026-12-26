package com.haelan.android

import android.app.Activity
import android.os.Bundle
import com.haelan.android.app.AppActivity

/**
 * A door to Phone sync, which was a screen of its own under this name until app 0.16.0. What an
 * earlier version left behind may still open it.
 */
class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        startActivity(AppActivity.phoneSync(this))
        finish()
    }
}
