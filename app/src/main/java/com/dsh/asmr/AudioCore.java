package com.dsh.asmr;

import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.media.audiofx.PresetReverb;
import android.media.audiofx.Virtualizer;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 全局调音核心。
 * 首选 DynamicsProcessing 挂到全局混音 session 0（10 段 EQ + 前级 + 限幅 + 左右平衡），
 * 失败时退到旧版 Equalizer（只能用手机自带的几段均衡，没有平衡），再不行就标记为不支持。
 *
 * 探测阶段只验证"能不能控制"，随后立刻释放；真正开启时才创建效果并挂上去，
 * 关闭时释放，避免长期占着系统音效槽位、和别的全局音效 App 打架。
 */
public class AudioCore {
    private static AudioCore instance;

    public static synchronized AudioCore get(Context c) {
        if (instance == null) instance = new AudioCore(c.getApplicationContext());
        return instance;
    }

    public static final int BANDS = 10;
    static final float[] CENTERS = {32f, 64f, 125f, 250f, 500f, 1000f, 2000f, 4000f, 8000f, 16000f};

    private final Context ctx;
    private final AudioManager am;

    private DynamicsProcessing dp;
    private int dpBands = 0;
    private Equalizer legacy;
    private float[] legacyCentersKhz = null;
    private short[] legacyRange = null;
    private int engine = 0;          // 0 不可用 / 1 DynamicsProcessing / 2 旧版 Equalizer
    private boolean probed = false;
    private boolean active = false;
    private final float[] gains = new float[BANDS];
    private float balance = 0f;      // -1 偏左 … +1 偏右
    private boolean limiter = true;
    private String error = "";
    private Throwable lastDpError;
    private Throwable lastLegacyError;

    // 环绕 / 空间（Virtualizer + PresetReverb，同样挂在全局 session 0）
    private Virtualizer virt;
    private PresetReverb rev;
    private boolean virtSupported = false, reverbSupported = false;
    private boolean spatialProbed = false;
    private boolean spatialOn = false;      // 3D 环绕开关
    private int spatialStrength = 70;       // 0..100
    private String space = "off";           // off / smallroom / mediumhall / largehall

    private AudioCore(Context c) {
        ctx = c;
        am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
    }

    public synchronized int engine() {
        if (!probed) probe();
        return engine;
    }

    /* ---------------- 探测（只验证，不留效果实例） ---------------- */

    private void probe() {
        if (probed) return;
        probed = true;
        error = "";
        lastDpError = null;
        lastLegacyError = null;

        // 先试 10 段，不行再试 5 段（个别机型对段数有限制）
        int bands = tryDp(BANDS) ? BANDS : (tryDp(5) ? 5 : 0);
        if (bands > 0) {
            dpBands = bands;
            engine = 1;
            return;
        }
        error = "DynamicsProcessing 不可用" + describeSuffix(lastDpError);
        try {
            Equalizer e = new Equalizer(0, 0);
            try {
                if (!e.hasControl()) {
                    lastLegacyError = new IllegalStateException("系统拒绝控制全局均衡器");
                    throw lastLegacyError;
                }
                short nb = e.getNumberOfBands();
                float[] cents = new float[nb];
                for (short b = 0; b < nb; b++) cents[b] = e.getCenterFreq(b) / 1000f;
                legacyCentersKhz = cents;
                legacyRange = e.getBandLevelRange();
                engine = 2;
            } finally {
                try { e.setEnabled(false); } catch (Throwable ignored) {}
                try { e.release(); } catch (Throwable ignored) {}
            }
        } catch (Throwable t) {
            if (lastLegacyError == null) lastLegacyError = t;
            error += "；Equalizer 也不可用" + describeSuffix(lastLegacyError);
            engine = 0;
        }
    }

    /** 试建一次 DynamicsProcessing（关闭状态），成功就释放并返回 true */
    private boolean tryDp(int bands) {
        DynamicsProcessing d = null;
        try {
            DynamicsProcessing.Config cfg = new DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                    2,
                    true, bands,
                    false, 0,
                    false, 0,
                    true)
                    .setPreferredFrameDuration(20f)
                    .build();
            d = new DynamicsProcessing(0, 0, cfg);
            if (!d.hasControl()) {
                lastDpError = new IllegalStateException("系统拒绝控制全局音效");
                return false;
            }
            return true;
        } catch (Throwable t) {
            lastDpError = t;
            return false;
        } finally {
            if (d != null) {
                try { d.setEnabled(false); } catch (Throwable ignored) {}
                try { d.release(); } catch (Throwable ignored) {}
            }
        }
    }

    /** 探测虚拟环绕 / 预设混响能否挂到全局混音上（只验证，用完立刻释放） */
    private void probeSpatial() {
        if (spatialProbed) return;
        spatialProbed = true;
        Virtualizer v = null;
        try {
            v = new Virtualizer(0, 0);
            if (v.hasControl() && v.getStrengthSupported()) virtSupported = true;
        } catch (Throwable ignored) {
        } finally {
            if (v != null) {
                try { v.setEnabled(false); } catch (Throwable ignored) {}
                try { v.release(); } catch (Throwable ignored) {}
            }
        }
        PresetReverb r = null;
        try {
            r = new PresetReverb(0, 0);
            if (r.hasControl()) reverbSupported = true;
        } catch (Throwable ignored) {
        } finally {
            if (r != null) {
                try { r.setEnabled(false); } catch (Throwable ignored) {}
                try { r.release(); } catch (Throwable ignored) {}
            }
        }
    }

    private static short presetCode(String s) {
        if ("smallroom".equals(s)) return PresetReverb.PRESET_SMALLROOM;
        if ("mediumroom".equals(s)) return PresetReverb.PRESET_MEDIUMROOM;
        if ("mediumhall".equals(s)) return PresetReverb.PRESET_MEDIUMHALL;
        if ("largehall".equals(s)) return PresetReverb.PRESET_LARGEHALL;
        if ("plate".equals(s)) return PresetReverb.PRESET_PLATE;
        return PresetReverb.PRESET_NONE;
    }

    private void parseSpatial(String json) {
        if (json == null) return;
        try {
            JSONObject o = new JSONObject(json);
            spatialOn = o.optBoolean("v", false);
            spatialStrength = (int) clamp(o.optInt("s", 70), 0, 100);
            String r = o.optString("r", "off");
            space = (r == null || r.isEmpty()) ? "off" : r;
        } catch (Throwable ignored) {}
    }

    private static String describeSuffix(Throwable t) {
        if (t == null) return "";
        String msg = t.getMessage();
        return "（" + t.getClass().getSimpleName() + (msg == null || msg.isEmpty() ? "" : " " + msg) + "）";
    }

    /* ---------------- 应用 ---------------- */

    public synchronized void apply(float[] g, float bal, boolean lim, boolean on) {
        apply(g, bal, lim, on, null);
    }

    public synchronized void apply(float[] g, float bal, boolean lim, boolean on, String spatialJson) {
        if (g != null) {
            for (int i = 0; i < BANDS && i < g.length; i++) gains[i] = clamp(g[i], -10f, 10f);
        }
        balance = clamp(bal, -1f, 1f);
        limiter = lim;
        parseSpatial(spatialJson);
        if (!probed) probe();
        active = on && engine != 0;
        if (!active) { releaseEffects(); return; }
        push();
    }

    public synchronized void setActive(boolean on) {
        if (!probed) probe();
        active = on && engine != 0;
        if (!active) { releaseEffects(); return; }
        push();
    }

    private void push() {
        if (engine == 0 || !active) return;
        try {
            if (engine == 1) pushDp();
            else pushLegacy();
        } catch (Throwable t) {
            error = "应用失败" + describeSuffix(t);
            active = false;
            releaseEffects();
            return;
        }
        pushSpatial();
    }

    /** 3D 环绕（Virtualizer）+ 空间混响（PresetReverb）。失败不影响 EQ，只把对应能力标为不可用。 */
    private void pushSpatial() {
        probeSpatial();
        try {
            if (spatialOn && virtSupported) {
                if (virt == null) {
                    virt = new Virtualizer(0, 0);
                    if (!virt.hasControl() || !virt.getStrengthSupported()) {
                        try { virt.release(); } catch (Throwable ignored) {}
                        virt = null;
                        virtSupported = false;
                    }
                }
                if (virt != null) {
                    try { virt.setStrength((short) clamp(spatialStrength * 10, 0, 1000)); } catch (Throwable ignored) {}
                    virt.setEnabled(true);
                }
            } else if (virt != null) {
                virt.setEnabled(false);
            }
        } catch (Throwable t) {
            try { if (virt != null) { virt.setEnabled(false); virt.release(); } } catch (Throwable ignored) {}
            virt = null;
            virtSupported = false;
            error = "3D 环绕在本机不可用" + describeSuffix(t);
        }
        try {
            short p = presetCode(space);
            if (p != PresetReverb.PRESET_NONE && reverbSupported) {
                if (rev == null) {
                    rev = new PresetReverb(0, 0);
                    if (!rev.hasControl()) {
                        try { rev.release(); } catch (Throwable ignored) {}
                        rev = null;
                        reverbSupported = false;
                    }
                }
                if (rev != null) {
                    rev.setPreset(p);
                    rev.setEnabled(true);
                }
            } else if (rev != null) {
                rev.setEnabled(false);
            }
        } catch (Throwable t) {
            try { if (rev != null) { rev.setEnabled(false); rev.release(); } } catch (Throwable ignored) {}
            rev = null;
            reverbSupported = false;
            error = "空间混响在本机不可用" + describeSuffix(t);
        }
    }

    private void pushDp() throws Exception {
        if (dp == null) {
            DynamicsProcessing.Config cfg = new DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                    2,
                    true, dpBands,
                    false, 0,
                    false, 0,
                    true)
                    .setPreferredFrameDuration(20f)
                    .build();
            dp = new DynamicsProcessing(0, 0, cfg);
            if (!dp.hasControl()) {
                error = "全局音效控制权被别的 App 占着";
                active = false;
                releaseEffects();
                return;
            }
        }
        int n = dpBands;
        float maxBoost = 0f;
        for (float v : gains) if (v > maxBoost) maxBoost = v;
        float preamp = maxBoost > 0f ? -(maxBoost + 0.8f) : 0f;

        float[] cents = logCenters(n);
        DynamicsProcessing.Eq stage = new DynamicsProcessing.Eq(true, true, n);
        for (int i = 0; i < n; i++) {
            float edge = i < n - 1 ? (float) Math.sqrt(cents[i] * cents[i + 1]) : 20000f;
            float g = n == BANDS ? gains[i] : interpAt(cents[i]);
            stage.setBand(i, new DynamicsProcessing.EqBand(true, edge, clamp(g, -10f, 10f)));
        }
        dp.setPreEqAllChannelsTo(stage);

        // 左右平衡：偏右时衰减左声道，偏左时衰减右声道（最多 40 dB）。
        // 个别机型不接受单声道前级增益：失败就退回只做整体前级，不能连累 EQ 一起失效。
        float gl = clamp(preamp + (balance > 0f ? -balance * 40f : 0f), -60f, 10f);
        float gr = clamp(preamp + (balance < 0f ? balance * 40f : 0f), -60f, 10f);
        try {
            int ch = dp.getChannelCount();
            if (ch >= 1 && Math.abs(gl - preamp) > 0.01f) dp.setInputGainbyChannel(0, gl);
            else if (ch >= 1) dp.setInputGainbyChannel(0, preamp);
            if (ch >= 2 && Math.abs(gr - preamp) > 0.01f) dp.setInputGainbyChannel(1, gr);
            else if (ch >= 2) dp.setInputGainbyChannel(1, preamp);
            if (ch < 2 && balance != 0f) error = "这台手机只报告了 1 个声道，左右平衡不生效";
        } catch (Throwable t) {
            dp.setInputGainAllChannelsTo(preamp);
            error = "左右平衡在本机不可用" + describeSuffix(t);
        }

        dp.setLimiterAllChannelsTo(
                new DynamicsProcessing.Limiter(true, limiter, 0, 1f, 60f, 10f, -1.5f, 0f));

        dp.setEnabled(true);
        error = "";
    }

    private void pushLegacy() throws Exception {
        if (legacy == null) {
            legacy = new Equalizer(0, 0);
            if (!legacy.hasControl()) {
                error = "全局均衡器控制权被别的 App 占着";
                active = false;
                releaseEffects();
                return;
            }
        }
        if (legacyCentersKhz == null || legacyRange == null) return;
        for (int b = 0; b < legacyCentersKhz.length; b++) {
            float g = interpAt(legacyCentersKhz[b]);
            int mb = Math.round(g * 100f);
            mb = Math.max(legacyRange[0], Math.min(legacyRange[1], mb));
            legacy.setBandLevel((short) b, (short) mb);
        }
        legacy.setEnabled(true);
        error = "";
    }

    /** 把 {@link #CENTERS} 上的增益按对数频率线性插值到任意频率 */
    private float interpAt(float fc) {
        if (fc <= CENTERS[0]) return gains[0];
        if (fc >= CENTERS[BANDS - 1]) return gains[BANDS - 1];
        for (int i = 0; i < BANDS - 1; i++) {
            if (fc <= CENTERS[i + 1]) {
                double t = Math.log(fc / CENTERS[i]) / Math.log(CENTERS[i + 1] / CENTERS[i]);
                return (float) (gains[i] + (gains[i + 1] - gains[i]) * t);
            }
        }
        return gains[BANDS - 1];
    }

    private static float[] logCenters(int n) {
        float[] c = new float[n];
        double ratio = Math.log(CENTERS[BANDS - 1] / CENTERS[0]);
        for (int i = 0; i < n; i++) {
            c[i] = (float) (CENTERS[0] * Math.exp(ratio * i / (n - 1)));
        }
        return c;
    }

    /* ---------------- 音量 / 勿扰 ---------------- */

    public synchronized boolean setVolumePercent(float pct) {
        if (am == null) return false;
        try {
            pct = clamp(pct, 0f, 1f);
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int min = 0;
            if (Build.VERSION.SDK_INT >= 28) min = am.getStreamMinVolume(AudioManager.STREAM_MUSIC);
            int idx = min + Math.round(pct * (max - min));
            am.setStreamVolume(AudioManager.STREAM_MUSIC, idx, 0);
            return true;
        } catch (Throwable t) {
            error = "调音量失败" + describeSuffix(t);
            return false;
        }
    }

    public synchronized boolean setDnd(boolean on) {
        try {
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null || !nm.isNotificationPolicyAccessGranted()) return false;
            nm.setInterruptionFilter(on
                    ? NotificationManager.INTERRUPTION_FILTER_PRIORITY
                    : NotificationManager.INTERRUPTION_FILTER_ALL);
            return true;
        } catch (Throwable t) {
            error = "勿扰模式失败" + describeSuffix(t);
            return false;
        }
    }

    /* ---------------- 状态 ---------------- */

    public synchronized String stateJson() {
        JSONObject o = new JSONObject();
        try {
            if (!probed) probe();
            probeSpatial();
            o.put("engine", engine == 1 ? "dp" : (engine == 2 ? "legacy" : "none"));
            o.put("active", active);
            o.put("error", error == null ? "" : error);
            o.put("bands", dpBands);

            JSONArray ga = new JSONArray();
            for (float v : gains) ga.put(v);
            o.put("gains", ga);
            o.put("balance", balance);
            o.put("limiter", limiter);
            JSONObject sp = new JSONObject();
            sp.put("on", spatialOn);
            sp.put("strength", spatialStrength);
            sp.put("space", space == null ? "off" : space);
            sp.put("canVirt", virtSupported);
            sp.put("canRev", reverbSupported);
            o.put("spatial", sp);

            JSONObject vol = new JSONObject();
            if (am != null) {
                int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int min = 0;
                if (Build.VERSION.SDK_INT >= 28) min = am.getStreamMinVolume(AudioManager.STREAM_MUSIC);
                vol.put("cur", cur);
                vol.put("max", max);
                vol.put("min", min);
                vol.put("percent", max > min ? (float) (cur - min) * 100f / (max - min) : 0f);
                vol.put("fixed", am.isVolumeFixed());
            }
            o.put("volume", vol);
            o.put("device", deviceJson());

            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            JSONObject dnd = new JSONObject();
            if (nm != null) {
                boolean access = nm.isNotificationPolicyAccessGranted();
                dnd.put("access", access);
                dnd.put("on", access
                        && nm.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL);
            }
            o.put("dnd", dnd);
        } catch (Throwable t) {
            try { o.put("error", "状态读取失败" + describeSuffix(t)); } catch (Throwable ignored) {}
        }
        return o.toString();
    }

    private JSONObject deviceJson() throws Exception {
        JSONObject o = new JSONObject();
        AudioDeviceInfo chosen = null;
        if (am == null) {
            o.put("kind", "unknown");
            o.put("name", "");
            return o;
        }
        if (Build.VERSION.SDK_INT >= 30) {
            AudioAttributes attr = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            java.util.List<AudioDeviceInfo> list = am.getAudioDevicesForAttributes(attr);
            if (list != null && !list.isEmpty()) chosen = list.get(0);
        }
        if (chosen == null) {
            AudioDeviceInfo[] arr = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            if (arr != null) {
                for (AudioDeviceInfo d : arr) {
                    int t = d.getType();
                    if (t != AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                            && t != AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE
                            && t != AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                        chosen = d;
                        break;
                    }
                }
                if (chosen == null && arr.length > 0) chosen = arr[0];
            }
        }
        if (chosen == null) {
            o.put("kind", "unknown");
            o.put("name", "");
            return o;
        }
        int t = chosen.getType();
        String kind;
        if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                || t == AudioDeviceInfo.TYPE_BLE_HEADSET
                || t == AudioDeviceInfo.TYPE_BLE_BROADCAST
                || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
            kind = "bt";
        } else if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                || t == AudioDeviceInfo.TYPE_WIRED_HEADSET) {
            kind = "wired";
        } else if (t == AudioDeviceInfo.TYPE_USB_HEADSET
                || t == AudioDeviceInfo.TYPE_USB_DEVICE) {
            kind = "usb";
        } else if (t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                || t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER_SAFE) {
            kind = "speaker";
        } else if (t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
            kind = "earpiece";
        } else {
            kind = "other";
        }
        CharSequence pn = chosen.getProductName();
        o.put("kind", kind);
        o.put("name", pn == null ? "" : pn.toString());
        return o;
    }

    /* ---------------- 释放 ---------------- */

    private void releaseEffects() {
        try {
            if (dp != null) {
                dp.setEnabled(false);
                dp.release();
            }
        } catch (Throwable ignored) {}
        try {
            if (legacy != null) {
                legacy.setEnabled(false);
                legacy.release();
            }
        } catch (Throwable ignored) {}
        try {
            if (virt != null) {
                virt.setEnabled(false);
                virt.release();
            }
        } catch (Throwable ignored) {}
        try {
            if (rev != null) {
                rev.setEnabled(false);
                rev.release();
            }
        } catch (Throwable ignored) {}
        dp = null;
        legacy = null;
        virt = null;
        rev = null;
    }

    public synchronized void release() {
        active = false;
        releaseEffects();
        dpBands = 0;
        legacyCentersKhz = null;
        legacyRange = null;
        engine = 0;
        probed = false;
        spatialProbed = false;
        virtSupported = false;
        reverbSupported = false;
    }

    static float clamp(float v, float lo, float hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }
}
