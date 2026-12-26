package app.floatphone.shell

import android.app.ProgressDialog
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

class AppUpdateManager(private val activity: MainActivity) {
    private data class Release(val versionCode: Int, val apkUrl: String)

    private val preferences = activity.getSharedPreferences("app_updates", 0)
    private val client = OkHttpClient()
    private var checkCall: Call? = null
    private var downloadCall: Call? = null
    private var pendingPermissionUpdate: Release? = null
    private var progressDialog: ProgressDialog? = null
    private var destroyed = false

    fun checkForUpdate() {
        if (destroyed || activity.isFinishing || checkCall != null) return
        val now = System.currentTimeMillis()
        val lastCheck = preferences.getLong(KEY_LAST_CHECK, 0)
        if (now - lastCheck < CHECK_INTERVAL_MS) return

        val request = Request.Builder()
            .url(RELEASES_API)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "FloatShell/${MainActivity.VERSION}")
            .build()
        val call = client.newCall(request)
        checkCall = call
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, error: IOException) {
                activity.runOnUiThread {
                    checkCall = null
                    preferences.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
                }
            }

            override fun onResponse(call: Call, response: Response) {
                val release = runCatching {
                    response.use { result ->
                        if (result.isSuccessful) parseRelease(result.body?.string().orEmpty()) else null
                    }
                }.getOrNull()
                activity.runOnUiThread {
                    checkCall = null
                    preferences.edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
                    if (!destroyed && release != null && release.versionCode > BuildConfig.VERSION_CODE) {
                        showUpdatePrompt(release)
                    }
                }
            }
        })
    }

    fun onResume() {
        val update = pendingPermissionUpdate
        if (update != null && activity.packageManager.canRequestPackageInstalls()) {
            pendingPermissionUpdate = null
            downloadAndInstall(update)
        } else if (update == null) {
            checkForUpdate()
        }
    }

    fun destroy() {
        destroyed = true
        checkCall?.cancel()
        downloadCall?.cancel()
        progressDialog?.dismiss()
        checkCall = null
        downloadCall = null
        progressDialog = null
    }

    private fun parseRelease(jsonText: String): Release? {
        val releaseJson = JSONObject(jsonText)
        val versionCode = RELEASE_TAG.matchEntire(releaseJson.optString("tag_name"))
            ?.groupValues?.getOrNull(1)?.toIntOrNull() ?: return null
        val assets = releaseJson.optJSONArray("assets") ?: return null
        for (index in 0 until assets.length()) {
            val asset = assets.optJSONObject(index) ?: continue
            if (asset.optString("name") != APK_ASSET_NAME) continue
            val url = asset.optString("browser_download_url")
            if (!url.startsWith(RELEASE_DOWNLOAD_PREFIX)) return null
            return Release(versionCode, url)
        }
        return null
    }

    private fun showUpdatePrompt(release: Release) {
        if (preferences.getInt(KEY_DISMISSED_VERSION, 0) == release.versionCode) return
        AlertDialog.Builder(activity)
            .setTitle("Float 有新版本")
            .setMessage("当前版本 ${MainActivity.VERSION}，发现版本 1.0.${release.versionCode}。更新不会清除应用数据。")
            .setNegativeButton("稍后") { _, _ ->
                preferences.edit().putInt(KEY_DISMISSED_VERSION, release.versionCode).apply()
            }
            .setPositiveButton("立即更新") { _, _ -> requestInstallPermission(release) }
            .show()
    }

    private fun requestInstallPermission(release: Release) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()) {
            downloadAndInstall(release)
            return
        }

        AlertDialog.Builder(activity)
            .setTitle("允许安装 Float 更新")
            .setMessage("Android 需要你允许 Float 安装本应用的更新。不会卸载当前版本。")
            .setNegativeButton("取消", null)
            .setPositiveButton("打开设置") { _, _ ->
                pendingPermissionUpdate = release
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${activity.packageName}"),
                )
                activity.startActivity(intent)
            }
            .show()
    }

    private fun downloadAndInstall(release: Release) {
        if (downloadCall != null || destroyed) return
        val updateDirectory = File(activity.cacheDir, "updates")
        if (!updateDirectory.exists() && !updateDirectory.mkdirs()) {
            showMessage("无法创建更新缓存目录。")
            return
        }
        val apkFile = File(updateDirectory, APK_ASSET_NAME)
        apkFile.delete()

        progressDialog = ProgressDialog(activity).apply {
            setMessage("正在下载 Float 更新…")
            setProgressStyle(ProgressDialog.STYLE_SPINNER)
            setCancelable(true)
            setOnCancelListener { downloadCall?.cancel() }
            show()
        }

        val request = Request.Builder().url(release.apkUrl).build()
        val call = client.newCall(request)
        downloadCall = call
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, error: IOException) {
                apkFile.delete()
                activity.runOnUiThread {
                    finishDownload()
                    if (!call.isCanceled() && !destroyed) showMessage("更新下载失败，请检查网络后重试。")
                }
            }

            override fun onResponse(call: Call, response: Response) {
                val result = runCatching {
                    response.use { download ->
                        if (!download.isSuccessful) throw IOException("HTTP ${download.code}")
                        val body = download.body ?: throw IOException("Empty APK response")
                        body.byteStream().use { input ->
                            FileOutputStream(apkFile).use { output -> input.copyTo(output) }
                        }
                    }
                    validateApk(apkFile)
                }
                activity.runOnUiThread {
                    finishDownload()
                    if (destroyed) {
                        apkFile.delete()
                    } else if (result.isSuccess) {
                        installApk(apkFile)
                    } else {
                        apkFile.delete()
                        showMessage(result.exceptionOrNull()?.message ?: "更新包校验失败，已保留当前版本。")
                    }
                }
            }
        })
    }

    private fun validateApk(apkFile: File) {
        @Suppress("DEPRECATION")
        val signingFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }
        @Suppress("DEPRECATION")
        val updateInfo = activity.packageManager.getPackageArchiveInfo(apkFile.absolutePath, signingFlag)
            ?: throw IOException("下载的更新包无法读取，已保留当前版本。")
        if (updateInfo.packageName != activity.packageName) {
            throw IOException("更新包应用标识不一致，已停止安装并保留当前版本。")
        }
        val currentInfo = activity.packageManager.getPackageInfo(activity.packageName, signingFlag)
        if (signerDigests(updateInfo) != signerDigests(currentInfo)) {
            throw IOException("更新包签名与当前 APK 不一致，无法覆盖安装。当前应用和数据均未更改；请勿卸载旧版。")
        }
        if (versionCode(updateInfo) <= BuildConfig.VERSION_CODE) {
            throw IOException("更新包版本号未高于当前版本，已停止安装。")
        }
    }

    private fun signerDigests(packageInfo: PackageInfo): Set<String> {
        @Suppress("DEPRECATION")
        val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            packageInfo.signingInfo?.apkContentsSigners.orEmpty()
        } else {
            packageInfo.signatures.orEmpty()
        }
        return signatures.map { signature ->
            MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())
                .joinToString("") { byte -> "%02x".format(byte) }
        }.toSet()
    }

    private fun versionCode(packageInfo: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) packageInfo.longVersionCode
        else {
            @Suppress("DEPRECATION")
            packageInfo.versionCode.toLong()
        }

    private fun installApk(apkFile: File) {
        runCatching {
            val apkUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile,
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(installIntent)
        }.onFailure {
            apkFile.delete()
            showMessage("无法打开系统安装程序，请稍后重试。")
        }
    }

    private fun finishDownload() {
        progressDialog?.dismiss()
        progressDialog = null
        downloadCall = null
    }

    private fun showMessage(message: String) {
        if (!activity.isFinishing && !destroyed) {
            Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
        }
    }

    private companion object {
        const val REPOSITORY = "cu-ui/ai-virtual-phoneooo"
        const val APK_ASSET_NAME = "float-shell.apk"
        const val RELEASES_API = "https://api.github.com/repos/$REPOSITORY/releases/latest"
        const val RELEASE_DOWNLOAD_PREFIX = "https://github.com/$REPOSITORY/releases/download/"
        const val KEY_LAST_CHECK = "last_check_at"
        const val KEY_DISMISSED_VERSION = "dismissed_version"
        const val CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L
        val RELEASE_TAG = Regex("float-shell-v(\\d+)")
    }
}