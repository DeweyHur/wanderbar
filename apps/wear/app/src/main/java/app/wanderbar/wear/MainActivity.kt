package app.wanderbar.wear

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import kotlinx.coroutines.delay

private val Pink = Color(0xFFFF6FA5)

/**
 * The watch screen: what to do now (exercise, "Set 2 of 4", or the rest countdown) and the heart rate. The phone
 * stays in charge of the workout; this mirrors it so a glance at the wrist is enough.
 */
class MainActivity : ComponentActivity() {
    private var stopListening: (() -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Notes.channel(this)
        Store.load(this)
        setContent { MaterialTheme { Screen() } }
    }

    override fun onResume() {
        super.onResume()
        // In front, Android allows the workout service (it then keeps going with the screen off).
        if (Store.load(this) != null) {
            WorkoutService.tryStart(this)
            if (stopListening == null) stopListening = Exercise.listen(this)
        }
    }

    override fun onPause() {
        stopListening?.invoke()
        stopListening = null
        super.onPause()
    }
}

@Composable
private fun Screen() {
    val ctx = LocalContext.current
    val current by Store.current.collectAsState()
    val bpm by Store.bpm.collectAsState()
    var heartOk by remember { mutableStateOf(Exercise.granted(ctx, Exercise.heartPermission())) }
    var backgroundOk by remember { mutableStateOf(Exercise.granted(ctx, Exercise.backgroundPermission())) }
    var exactOk by remember { mutableStateOf(RestAlarm.exactAllowed(ctx)) }
    var notesOk by remember { mutableStateOf(Notes.allowed(ctx)) }
    val askNotes = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        notesOk = Notes.allowed(ctx)
        // Refused before: Android won't ask again, so open the app's notification settings.
        if (!ok && !notesOk) {
            runCatching {
                ctx.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }
    }
    val askForeground = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        heartOk = Exercise.granted(ctx, Exercise.heartPermission())
    }
    val askBackground = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        backgroundOk = Exercise.granted(ctx, Exercise.backgroundPermission())
    }
    var now by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(500)
            now++
        }
    }

    Column(
        modifier = Modifier.fillMaxSize().padding(horizontal = 18.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val c = current
        // Re-read the clock on every tick so the countdowns move.
        val nowMs = remember(now) { System.currentTimeMillis() }
        LaunchedEffect(now / 4) {
            exactOk = RestAlarm.exactAllowed(ctx)
            notesOk = Notes.allowed(ctx)
        }
        // Without notifications the watch can't show the workout or buzz when a rest ends: ask first, always.
        if (heartOk && !notesOk) {
            Text(stringResource(R.string.allow_notes_hint), textAlign = TextAlign.Center, fontSize = 12.sp)
            Button(
                onClick = {
                    if (Build.VERSION.SDK_INT >= 33 && !Exercise.granted(ctx, Manifest.permission.POST_NOTIFICATIONS)) {
                        askNotes.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        runCatching {
                            ctx.startActivity(
                                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                            )
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 8.dp),
                colors = ButtonDefaults.buttonColors(backgroundColor = Pink),
            ) { Text(stringResource(R.string.allow_notes), fontSize = 12.sp) }
        }
        when {
            !heartOk -> {
                Text(stringResource(R.string.idle), textAlign = TextAlign.Center, fontSize = 14.sp)
                Button(
                    onClick = {
                        val wanted = mutableListOf(Exercise.heartPermission(), Manifest.permission.ACTIVITY_RECOGNITION)
                        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
                        askForeground.launch(wanted.toTypedArray())
                    },
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    colors = ButtonDefaults.buttonColors(backgroundColor = Pink),
                ) { Text(stringResource(R.string.allow)) }
            }
            c == null -> {
                Text(stringResource(R.string.idle), textAlign = TextAlign.Center, fontSize = 15.sp)
                if (!exactOk && Build.VERSION.SDK_INT >= 31) {
                    Text(stringResource(R.string.allow_exact_hint), textAlign = TextAlign.Center, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                    Button(
                        onClick = {
                            runCatching {
                                ctx.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + ctx.packageName)))
                            }
                        },
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    ) { Text(stringResource(R.string.allow_exact), fontSize = 12.sp) }
                }
                if (!backgroundOk) {
                    Text(stringResource(R.string.allow_background_hint), textAlign = TextAlign.Center, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                    Button(
                        onClick = { askBackground.launch(Exercise.backgroundPermission()) },
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    ) { Text(stringResource(R.string.allow_background), fontSize = 12.sp) }
                }
            }
            else -> {
                Text(c.dayName, fontSize = 12.sp, textAlign = TextAlign.Center, maxLines = 1)
                val minutes = ((nowMs - c.startedAt) / 60_000).coerceAtLeast(0).toInt()
                Text(stringResource(R.string.minutes, minutes), fontSize = 11.sp)
                when {
                    c.phase == "rest" && c.endsAt != null -> {
                        val left = ((c.endsAt - nowMs + 999) / 1000).coerceAtLeast(0)
                        Text(stringResource(R.string.next_set, c.set, c.total), fontSize = 14.sp, textAlign = TextAlign.Center)
                        Text("%d:%02d".format(left / 60, left % 60), fontSize = 44.sp, fontWeight = FontWeight.Bold)
                    }
                    c.exercise != null -> {
                        Text(c.exercise, fontSize = 15.sp, textAlign = TextAlign.Center, maxLines = 2)
                        Text(stringResource(R.string.set_of, c.set, c.total), fontSize = 30.sp, fontWeight = FontWeight.Bold, color = Pink)
                        c.target?.let { Text(it, fontSize = 13.sp) }
                        if (c.phase == "timed" && c.endsAt != null) {
                            val left = ((c.endsAt - nowMs + 999) / 1000).coerceAtLeast(0)
                            Text("%d:%02d".format(left / 60, left % 60), fontSize = 28.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                    else -> Text(stringResource(R.string.pick), fontSize = 14.sp, textAlign = TextAlign.Center)
                }
                bpm?.let { Text("♥ " + stringResource(R.string.bpm, it), fontSize = 16.sp, color = Pink, modifier = Modifier.padding(top = 4.dp)) }
            }
        }
    }
}
