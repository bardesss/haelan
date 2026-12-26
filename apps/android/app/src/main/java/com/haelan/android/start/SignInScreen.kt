package com.haelan.android.start

import androidx.annotation.StringRes
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.Heartbeat
import com.haelan.android.ui.HeartbeatStyle
import com.haelan.android.ui.WideButton

/** Where the website's sign-in sends whoever runs the server. */
private const val FORGOT_LINK = "https://github.com/bardesss/haelan#if-you-forget-your-password"

/**
 * Who you are, and on which server. [refusals] counts the refused passwords, each of which has
 * emptied its field and puts the person back in it.
 */
@Composable
fun SignInScreen(
    server: String,
    username: String,
    password: String,
    onServer: (String) -> Unit,
    onUsername: (String) -> Unit,
    onPassword: (String) -> Unit,
    working: Boolean,
    expired: Boolean,
    unencrypted: Boolean,
    @StringRes error: Int?,
    refusals: Int,
    onSubmit: () -> Unit,
) {
    val gutter = Modifier.padding(horizontal = dimensionResource(R.dimen.space_4))
    val focus = LocalFocusManager.current
    val passwordField = remember { FocusRequester() }
    // Kept over a rotation, which must not take somebody out of the field they went on to.
    var answered by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(refusals) {
        if (refusals > answered) passwordField.requestFocus()
        answered = refusals
    }
    fun submit() {
        focus.clearFocus()
        onSubmit()
    }
    StartPage {
        Heartbeat(working, HeartbeatStyle.LINE, spoken = stringResource(R.string.start_working), modifier = Modifier.padding(top = 56.dp))
        StartTitle(stringResource(R.string.app_name), gutter.padding(top = dimensionResource(R.dimen.space_4)), style = MaterialTheme.typography.displaySmall)
        StartText(stringResource(R.string.start_tagline), gutter)
        Column(gutter.padding(top = dimensionResource(R.dimen.space_7)), Arrangement.spacedBy(dimensionResource(R.dimen.space_3))) {
            if (expired) StartText(stringResource(R.string.start_expired))
            if (unencrypted) StartText(stringResource(R.string.start_unencrypted))
            Field(
                stringResource(R.string.start_server), server, onServer,
                KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
                hint = stringResource(R.string.start_server_hint),
            )
            Field(
                stringResource(R.string.start_username), username, onUsername,
                KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next),
                Modifier.semantics { contentType = ContentType.Username },
            )
            // Above the password, which a refusal opens the keyboard for: below it, the keyboard hides this.
            if (error != null) StartProblem(stringResource(error))
            Field(
                stringResource(R.string.start_password), password, onPassword,
                KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                Modifier.focusRequester(passwordField).semantics { contentType = ContentType.Password },
                onDone = ::submit, hidden = true,
            )
            WideButton(stringResource(if (working) R.string.start_working else R.string.start_submit), onClick = ::submit)
        }
        Column(gutter.padding(vertical = dimensionResource(R.dimen.space_4))) {
            StartText(stringResource(R.string.start_forgot))
            val links = LocalUriHandler.current
            // A phone without a browser throws, and has nowhere to show the page.
            TextButton({ runCatching { links.openUri(FORGOT_LINK) } }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text(stringResource(R.string.start_forgot_link), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.accent))
            }
        }
    }
}

@Composable
private fun Field(
    label: String,
    value: String,
    onValue: (String) -> Unit,
    keyboard: KeyboardOptions,
    modifier: Modifier = Modifier,
    hint: String? = null,
    onDone: (() -> Unit)? = null,
    hidden: Boolean = false,
) {
    val shape = RoundedCornerShape(dimensionResource(R.dimen.space_4))
    val touched = remember { MutableInteractionSource() }
    val focused by touched.collectIsFocusedAsState()
    val card = colorResource(R.color.surface_card)
    val ink = colorResource(R.color.text_primary)
    val quiet = colorResource(R.color.text_muted)
    TextField(
        value, onValue,
        modifier.fillMaxWidth().border(if (focused) 2.dp else 1.dp, colorResource(if (focused) R.color.accent else R.color.border_subtle), shape),
        label = { Text(label) },
        placeholder = hint?.let { { Text(it) } },
        singleLine = true,
        visualTransformation = if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = keyboard,
        // Without an action of its own, Next goes to the next field.
        keyboardActions = if (onDone != null) KeyboardActions(onDone = { onDone() }) else KeyboardActions.Default,
        interactionSource = touched,
        shape = shape,
        colors = TextFieldDefaults.colors(
            focusedContainerColor = card, unfocusedContainerColor = card,
            focusedTextColor = ink, unfocusedTextColor = ink,
            focusedLabelColor = quiet, unfocusedLabelColor = quiet,
            focusedPlaceholderColor = quiet, unfocusedPlaceholderColor = quiet,
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
        ),
    )
}
