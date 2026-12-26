package com.haelan.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.haelan.android.start.RationaleScreen
import com.haelan.android.ui.HaelanTheme

/**
 * Shown by Health Connect before its own grant screen. It starts us with an
 * intent, waits for RESULT_OK, and only then shows the permissions to grant.
 * A short explanation and a Continue button is all it takes to satisfy it.
 */
class RationaleActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            HaelanTheme {
                RationaleScreen {
                    setResult(RESULT_OK)
                    finish()
                }
            }
        }
    }
}
