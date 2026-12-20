use rand::{rngs::OsRng, RngCore};
use std::{
    ffi::{c_void, OsStr},
    fs::{self, File, OpenOptions},
    io,
    mem::ManuallyDrop,
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Component, Path, PathBuf, Prefix},
    process::Command,
    thread,
    time::Duration,
};
use windows::{
    core::{w, Interface, GUID, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HANDLE, HWND, POINT, PROPERTYKEY, RECT},
        Globalization::GetUserDefaultUILanguage,
        Graphics::{
            Dwm::{
                DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE,
                DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
            },
            Gdi::{
                GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, MONITORINFO,
                MONITOR_DEFAULTTONEAREST,
            },
        },
        Security::{
            GetTokenInformation, IsWellKnownSid, TokenElevation, TokenIntegrityLevel,
            WinMediumLabelSid, TOKEN_ELEVATION, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
                StructuredStorage::PROPVARIANT, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            Threading::{
                GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
            },
            Variant::VT_LPWSTR,
        },
        UI::{
            HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
            Shell::{
                FOLDERID_Desktop, FOLDERID_LocalAppData, FOLDERID_Programs, FOLDERID_Windows,
                IShellLinkW, PropertiesSystem::IPropertyStore, SHGetKnownFolderPath, ShellLink,
                KF_FLAG_DEFAULT,
            },
            WindowsAndMessaging::{
                GetClientRect, GetCursorPos, GetShellWindow, GetWindowRect,
                GetWindowThreadProcessId, MessageBoxW, SetWindowPos, MB_ICONERROR, MB_OK,
                SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER,
            },
        },
    },
};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

#[link(name = "kernel32")]
extern "system" {
    fn GetFileInformationByHandleEx(file: HANDLE, class: i32, data: *mut c_void, size: u32) -> i32;
    fn SetFileInformationByHandle(file: HANDLE, class: i32, data: *const c_void, size: u32) -> i32;
}

const FILE_READ_ATTRIBUTES: u32 = 0x80;
const FILE_LIST_DIRECTORY: u32 = 1;
const DELETE: u32 = 0x10000;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x00200000;
const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x02000000;
const FILE_SHARE_READ: u32 = 1;
const FILE_SHARE_WRITE: u32 = 2;
const FILE_SHARE_DELETE: u32 = 4;

const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF Toolkit";
const INSTALL_KEY: &str = r"Software\shrimpdev\PDF Toolkit";
const THEME_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
const SHELL_COMPRESS_KEY: &str =
    r"Software\Classes\SystemFileAssociations\.pdf\shell\PDFToolkitCompress";
const SHELL_OPEN_KEY: &str = r"Software\Classes\SystemFileAssociations\.pdf\shell\PDFToolkitOpen";
const APP_USER_MODEL_ID: &str = "win.shrimpdev.pdftoolkit";
const PRODUCT_NAME: &str = "PDF Toolkit";
const SHORTCUT_FILE: &str = "PDF Toolkit.lnk";
const MAIN_EXE: &str = "pdf-toolkit.exe";
const CLI_EXE: &str = "pdf-toolkit-cli.exe";

fn unsafe_path() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "untrusted setup path")
}

fn wide(value: &str) -> Vec<u16> {
    OsStr::new(value)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn hkcu() -> RegKey {
    RegKey::predef(HKEY_CURRENT_USER)
}

fn read_hkcu_string(key: &str, name: Option<&str>) -> Option<String> {
    hkcu()
        .open_subkey(key)
        .ok()?
        .get_value(name.unwrap_or(""))
        .ok()
}

fn read_hkcu_dword(key: &str, name: &str) -> Option<u32> {
    hkcu().open_subkey(key).ok()?.get_value(name).ok()
}

pub fn elevated() -> io::Result<bool> {
    let mut token = HANDLE::default();
    let mut elevation = TOKEN_ELEVATION::default();
    let mut len = 0;
    // SAFETY: Query only this process and close the owned token even on error.
    unsafe {
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        let result = GetTokenInformation(
            token,
            TokenElevation,
            Some((&raw mut elevation).cast()),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut len,
        );
        let _ = CloseHandle(token);
        result?;
    }
    Ok(elevation.TokenIsElevated != 0)
}

#[repr(C)]
#[derive(Default, PartialEq, Eq, Clone, Copy)]
struct FileId {
    volume: u64,
    id: [u8; 16],
}

impl FileId {
    fn read(file: &File, directory: bool) -> io::Result<Self> {
        let meta = file.metadata()?;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (directory && !meta.is_dir())
            || (!directory && !meta.is_file())
        {
            return Err(unsafe_path());
        }
        const FILE_ID_INFO: i32 = 18;
        let mut id = Self::default();
        // SAFETY: FILE_ID_INFO is a 64-bit volume serial followed by a 128-bit file ID.
        if unsafe {
            GetFileInformationByHandleEx(
                HANDLE(file.as_raw_handle()),
                FILE_ID_INFO,
                (&raw mut id).cast(),
                size_of::<Self>() as u32,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(id)
    }

    fn check(self, file: &File, directory: bool) -> io::Result<()> {
        if self != Self::read(file, directory)? {
            return Err(unsafe_path());
        }
        Ok(())
    }
}

fn delete_by_handle(file: &File) -> io::Result<()> {
    const FILE_DISPOSITION_INFO: i32 = 4;
    let delete = 1u8;
    // SAFETY: FILE_DISPOSITION_INFO contains one BOOLEAN.
    if unsafe {
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FILE_DISPOSITION_INFO,
            (&raw const delete).cast(),
            size_of_val(&delete) as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

struct PinnedDir {
    path: PathBuf,
    handle: File,
    id: FileId,
}

impl PinnedDir {
    fn open(path: &Path, access: u32, share: u32) -> io::Result<File> {
        OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES | access)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | share)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    }

    fn pin(path: PathBuf, owned: bool) -> io::Result<Self> {
        let access = if owned { DELETE } else { FILE_LIST_DIRECTORY };
        let handle = Self::open(&path, access, 0)?;
        let id = FileId::read(&handle, true)?;
        Ok(Self { path, handle, id })
    }

    fn check(&self) -> io::Result<()> {
        let current = Self::open(&self.path, 0, FILE_SHARE_DELETE)?;
        self.id.check(&current, true)
    }

    fn ancestors(root: &Path) -> io::Result<Vec<Self>> {
        let mut parts = root.components();
        let Some(Component::Prefix(prefix)) = parts.next() else {
            return Err(unsafe_path());
        };
        if !matches!(prefix.kind(), Prefix::Disk(_)) || parts.next() != Some(Component::RootDir) {
            return Err(unsafe_path());
        }
        let mut path = PathBuf::from(prefix.as_os_str());
        path.push(r"\");
        let mut pins = vec![Self::pin(path.clone(), false)?];
        for part in parts {
            let Component::Normal(name) = part else {
                return Err(unsafe_path());
            };
            path.push(name);
            pins.push(Self::pin(path.clone(), false)?);
        }
        Ok(pins)
    }
}

pub struct TempDir {
    ancestors: Vec<PinnedDir>,
    dir: PinnedDir,
    payload: Option<FileId>,
    cleanup: bool,
}

impl TempDir {
    pub fn webview() -> io::Result<Self> {
        Self::create(user_temp_root()?, "PDFToolkitSetup-wv2")
    }

    pub fn staging() -> io::Result<Self> {
        Self::create(user_temp_root()?, "PDFToolkitSetup")
    }

    fn create(root: PathBuf, prefix: &str) -> io::Result<Self> {
        let ancestors = PinnedDir::ancestors(&root)?;
        let mut random = [0; 16];
        OsRng
            .try_fill_bytes(&mut random)
            .map_err(io::Error::other)?;
        let path = root.join(format!("{prefix}-{:032x}", u128::from_ne_bytes(random)));
        fs::create_dir(&path)?;
        let dir = PinnedDir::pin(path, true)?;
        Ok(Self {
            ancestors,
            dir,
            payload: None,
            cleanup: true,
        })
    }

    pub fn path(&self) -> &Path {
        &self.dir.path
    }

    pub fn payload_path(&self) -> PathBuf {
        self.path().join("pdf-toolkit-nsis-payload.exe")
    }

    fn check_dirs(&self) -> io::Result<()> {
        for parent in &self.ancestors {
            parent.check()?;
        }
        self.dir.check()
    }

    pub fn create_payload(&mut self) -> io::Result<File> {
        self.cleanup = false;
        self.check_dirs()?;
        let writer = OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.payload_path())?;
        self.payload = Some(FileId::read(&writer, false)?);
        self.cleanup = true;
        Ok(writer)
    }

    fn checked_payload(&self, deleting: bool) -> io::Result<File> {
        let mut opts = OpenOptions::new();
        if deleting {
            opts.access_mode(FILE_READ_ATTRIBUTES | DELETE);
        } else {
            opts.read(true);
        }
        let file = opts
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.payload_path())?;
        self.payload.ok_or_else(unsafe_path)?.check(&file, false)?;
        Ok(file)
    }

    pub fn lock_payload(&mut self) -> io::Result<File> {
        self.cleanup = false;
        self.check_dirs()?;
        let file = self.checked_payload(false)?;
        self.cleanup = true;
        Ok(file)
    }

    fn remove_profile_contents(&self) -> io::Result<()> {
        self.check_dirs()?;
        for entry in fs::read_dir(self.path())? {
            let entry = entry?;
            let path = entry.path();
            let meta = fs::symlink_metadata(&path)?;
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return Err(unsafe_path());
            }
            if meta.is_dir() {
                fs::remove_dir_all(&path)?;
            } else {
                fs::remove_file(&path)?;
            }
        }
        Ok(())
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        if !self.cleanup {
            return;
        }
        for _ in 0..150 {
            if self.check_dirs().is_err() {
                return;
            }
            if self.payload.is_some() {
                let Ok(file) = self.checked_payload(true) else {
                    return;
                };
                if delete_by_handle(&file).is_ok() {
                    drop(file);
                    let _ = delete_by_handle(&self.dir.handle);
                }
                return;
            }
            match self
                .remove_profile_contents()
                .and_then(|_| delete_by_handle(&self.dir.handle))
            {
                Ok(()) => return,
                Err(e) if e.kind() == io::ErrorKind::InvalidData => return,
                Err(_) => thread::sleep(Duration::from_millis(100)),
            }
        }
    }
}

fn user_temp_root() -> io::Result<PathBuf> {
    // Strictly require LocalAppData\Temp from SHGetKnownFolderPath so caller TEMP/TMP
    // overrides can never redirect staging or WebView2 profiles to untrusted locations.
    let local = folder(&FOLDERID_LocalAppData)
        .filter(|p| is_local_disk_path(p))
        .ok_or_else(unsafe_path)?;
    let temp = local.join("Temp");
    if !temp.is_dir() {
        fs::create_dir_all(&temp)?;
    }
    let meta = fs::symlink_metadata(&temp)?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(unsafe_path());
    }
    Ok(temp)
}

pub fn is_local_disk_path(path: &Path) -> bool {
    let mut comps = path.components();
    let Some(Component::Prefix(prefix)) = comps.next() else {
        return false;
    };
    if !matches!(prefix.kind(), Prefix::Disk(_)) {
        return false;
    }
    if comps.next() != Some(Component::RootDir) {
        return false;
    }
    comps.all(|c| matches!(c, Component::Normal(_)))
}

fn is_trusted_regular_file(path: &Path) -> bool {
    if !is_local_disk_path(path) {
        return false;
    }
    match fs::symlink_metadata(path) {
        Ok(meta) => meta.is_file() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0,
        Err(_) => false,
    }
}

pub fn language(id: u16) -> &'static str {
    match id & 0x3ff {
        0x12 => "ko",
        0x11 => "ja",
        0x04 => match id {
            0x0404 | 0x0c04 | 0x1404 => "zh-TW",
            _ => "zh-CN",
        },
        _ => "en",
    }
}

pub fn system_language() -> &'static str {
    // SAFETY: GetUserDefaultUILanguage takes no parameters.
    language(unsafe { GetUserDefaultUILanguage() })
}

pub fn system_dark_mode() -> bool {
    read_hkcu_dword(THEME_KEY, "AppsUseLightTheme").is_some_and(|v| v == 0)
}

fn folder(id: &GUID) -> Option<PathBuf> {
    // SAFETY: The shell allocation is copied before CoTaskMemFree.
    unsafe {
        let p = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let path = p.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(p.0.cast()));
        path.filter(|p| p.is_absolute())
    }
}

pub fn install_dir() -> Option<PathBuf> {
    if let Some(previous) = read_hkcu_string(INSTALL_KEY, None) {
        let p = PathBuf::from(previous);
        if is_local_disk_path(&p) {
            return Some(p);
        }
    }
    Some(folder(&FOLDERID_LocalAppData)?.join(PRODUCT_NAME)).filter(|p| is_local_disk_path(p))
}

pub fn installed_exe() -> Option<PathBuf> {
    Some(install_dir()?.join(MAIN_EXE))
}

pub fn verified_installed_exe() -> Option<PathBuf> {
    let dir = install_dir()?;
    let dir_meta = fs::symlink_metadata(&dir).ok()?;
    if !dir_meta.is_dir() || dir_meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return None;
    }
    let exe = dir.join(MAIN_EXE);
    is_trusted_regular_file(&exe).then_some(exe)
}

pub fn installed_version() -> Option<String> {
    read_hkcu_string(UNINSTALL_KEY, Some("DisplayVersion"))
}

fn build_compress_command(app_exe: &Path) -> String {
    if let Some(dir) = app_exe.parent() {
        let cli = dir.join(CLI_EXE);
        if is_trusted_regular_file(&cli) {
            return format!("\"{}\" compress --preserve-text \"%1\"", cli.display());
        }
    }
    format!("\"{}\" --headless-compress \"%1\"", app_exe.display())
}

fn build_open_command(app_exe: &Path) -> String {
    format!("\"{}\" \"%1\"", app_exe.display())
}

fn extract_command_exe(command: &str) -> Option<&str> {
    let trimmed = command.trim();
    if let Some(rest) = trimmed.strip_prefix('"') {
        let end = rest.find('"')?;
        Some(&rest[..end])
    } else {
        trimmed.split_whitespace().next()
    }
}

fn matches_command_exe(command: &str, expected: &Path) -> bool {
    let Some(actual) = extract_command_exe(command) else {
        return false;
    };
    fn normalize(s: &str) -> &str {
        s.strip_prefix(r"\\?\").unwrap_or(s)
    }
    normalize(actual).eq_ignore_ascii_case(normalize(&expected.to_string_lossy()))
}

pub fn existing_explorer_menu() -> bool {
    let Some(exe) = installed_exe() else {
        return false;
    };
    let cli = exe.parent().map(|d| d.join(CLI_EXE));
    let compress_cmd = read_hkcu_string(&format!(r"{SHELL_COMPRESS_KEY}\command"), None);
    let open_cmd = read_hkcu_string(&format!(r"{SHELL_OPEN_KEY}\command"), None);
    let compress_ok = compress_cmd.as_deref().is_some_and(|cmd| {
        matches_command_exe(cmd, &exe)
            || cli.as_deref().is_some_and(|c| matches_command_exe(cmd, c))
    });
    let open_ok = open_cmd
        .as_deref()
        .is_some_and(|cmd| matches_command_exe(cmd, &exe));
    // Preserve/repair on upgrade if either PDF Toolkit menu entry is registered for this install.
    compress_ok || open_ok
}

pub fn set_explorer_menu(exe: &Path, enable: bool) -> io::Result<()> {
    if enable {
        let is_ko = system_language() == "ko";
        let compress_label = if is_ko {
            "PDF 툴킷: 용량 줄이기 (글자 유지)"
        } else {
            "PDF Toolkit: Reduce Size (Keep Text)"
        };
        let open_label = if is_ko {
            "PDF 툴킷으로 열기"
        } else {
            "Open with PDF Toolkit"
        };
        let icon = format!("\"{}\",0", exe.display());

        let (compress_key, _) = hkcu().create_subkey(SHELL_COMPRESS_KEY)?;
        compress_key.set_value("", &compress_label)?;
        compress_key.set_value("Icon", &icon)?;
        let (compress_cmd_key, _) = compress_key.create_subkey("command")?;
        compress_cmd_key.set_value("", &build_compress_command(exe))?;

        let (open_key, _) = hkcu().create_subkey(SHELL_OPEN_KEY)?;
        open_key.set_value("", &open_label)?;
        open_key.set_value("Icon", &icon)?;
        let (open_cmd_key, _) = open_key.create_subkey("command")?;
        open_cmd_key.set_value("", &build_open_command(exe))?;
    } else {
        for key in [SHELL_COMPRESS_KEY, SHELL_OPEN_KEY] {
            match hkcu().delete_subkey_all(key) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
    }
    Ok(())
}

pub fn existing_desktop_shortcut() -> bool {
    let Some(exe) = installed_exe() else {
        return false;
    };
    folder(&FOLDERID_Desktop)
        .is_some_and(|d| owned_shortcut(&d.join(SHORTCUT_FILE), &exe).unwrap_or(false))
}

struct ComGuard(bool);
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: Matches successful CoInitializeEx on this thread.
            unsafe { CoUninitialize() };
        }
    }
}

fn initialize_com() -> io::Result<ComGuard> {
    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    // S_OK (0) or S_FALSE (1) means we must call CoUninitialize; RPC_E_CHANGED_MODE means COM is already initialized.
    let initialized = hr.0 == 0 || hr.0 == 1;
    if !initialized && hr.0 != -2147417850i32 {
        return Err(io::Error::other(format!("CoInitializeEx failed: {hr:?}")));
    }

    Ok(ComGuard(initialized))
}

// Inspect the stored target without resolving the link or opening its destination.
fn owned_shortcut(path: &Path, exe: &Path) -> io::Result<bool> {
    use windows::Win32::{System::Com::STGM_READ, UI::Shell::SLGP_RAWPATH};
    let _guard = initialize_com()?;
    let path_w = wide(&path.to_string_lossy());
    let mut target = vec![0u16; 32768];
    unsafe {
        let link: IShellLinkW =
            CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(io::Error::other)?;
        let persist: IPersistFile = link.cast().map_err(io::Error::other)?;
        persist
            .Load(PCWSTR(path_w.as_ptr()), STGM_READ)
            .map_err(io::Error::other)?;
        link.GetPath(&mut target, std::ptr::null_mut(), SLGP_RAWPATH.0 as u32)
            .map_err(io::Error::other)?;
    }
    let end = target.iter().position(|c| *c == 0).unwrap_or(target.len());
    let target = String::from_utf16_lossy(&target[..end]);
    Ok(target.eq_ignore_ascii_case(&exe.to_string_lossy()))
}

fn sync_shortcut(path: &Path, exe: &Path, enabled: bool) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(info) => {
            if !info.is_file()
                || info.file_attributes() & 0x400 != 0
                || !owned_shortcut(path, exe).unwrap_or(false)
            {
                return if enabled {
                    Err(io::ErrorKind::AlreadyExists.into())
                } else {
                    Ok(())
                };
            }
            if !enabled {
                return fs::remove_file(path);
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    if enabled {
        create_shortcut(path, exe)
    } else {
        Ok(())
    }
}

fn create_shortcut(link_path: &Path, target_exe: &Path) -> io::Result<()> {
    let _guard = initialize_com()?;
    let target_w = wide(&target_exe.to_string_lossy());
    let workdir_w = wide(
        &target_exe
            .parent()
            .unwrap_or_else(|| Path::new(""))
            .to_string_lossy(),
    );
    let desc_w = wide(PRODUCT_NAME);
    let link_w = wide(&link_path.to_string_lossy());

    // SAFETY: All UTF-16 buffers stay alive for the synchronous COM calls.
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| io::Error::other(e.to_string()))?;
        link.SetPath(PCWSTR(target_w.as_ptr()))
            .map_err(|e| io::Error::other(e.to_string()))?;
        link.SetWorkingDirectory(PCWSTR(workdir_w.as_ptr()))
            .map_err(|e| io::Error::other(e.to_string()))?;
        link.SetDescription(PCWSTR(desc_w.as_ptr()))
            .map_err(|e| io::Error::other(e.to_string()))?;
        link.SetIconLocation(PCWSTR(target_w.as_ptr()), 0)
            .map_err(|e| io::Error::other(e.to_string()))?;

        // Set PKEY_AppUserModel_ID so Windows taskbar grouping matches Tauri NSIS.
        if let Ok(store) = link.cast::<IPropertyStore>() {
            let key = PROPERTYKEY {
                fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
                pid: 5,
            };
            let mut app_id_w = wide(APP_USER_MODEL_ID);
            let mut variant = ManuallyDrop::new(PROPVARIANT::default());
            let inner = &mut *variant.Anonymous.Anonymous;
            inner.vt = VT_LPWSTR;
            inner.Anonymous.pwszVal = PWSTR(app_id_w.as_mut_ptr());
            let _ = store.SetValue(&key, &*variant);
            let _ = store.Commit();
        }

        let persist: IPersistFile = link.cast().map_err(|e| io::Error::other(e.to_string()))?;
        persist
            .Save(PCWSTR(link_w.as_ptr()), true)
            .map_err(|e| io::Error::other(e.to_string()))?;
    }
    Ok(())
}

pub fn apply_shortcuts(exe: &Path, desktop_shortcut: bool) -> io::Result<()> {
    let start_menu = folder(&FOLDERID_Programs)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Start Menu folder unavailable"))?;
    sync_shortcut(&start_menu.join(SHORTCUT_FILE), exe, true)?;
    match folder(&FOLDERID_Desktop) {
        Some(d) => sync_shortcut(&d.join(SHORTCUT_FILE), exe, desktop_shortcut),
        None if !desktop_shortcut => Ok(()),
        None => Err(io::ErrorKind::NotFound.into()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TargetMonitor {
    pub work_left: i32,
    pub work_top: i32,
    pub work_width: u32,
    pub work_height: u32,
    pub scale_factor: f64,
}

impl TargetMonitor {
    pub fn physical_size(self, logical_w: f64, logical_h: f64) -> (u32, u32) {
        let max_w = self.work_width.saturating_sub(24).max(320);
        let max_h = self.work_height.saturating_sub(24).max(240);
        (
            ((logical_w * self.scale_factor).round().max(1.0) as u32).min(max_w),
            ((logical_h * self.scale_factor).round().max(1.0) as u32).min(max_h),
        )
    }

    pub fn centered_position(self, outer_w: u32, outer_h: u32) -> (i32, i32) {
        (
            self.work_left + self.work_width.saturating_sub(outer_w) as i32 / 2,
            self.work_top + self.work_height.saturating_sub(outer_h) as i32 / 2,
        )
    }
}

pub fn cursor_monitor() -> Option<TargetMonitor> {
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_err() {
            return None;
        }
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if hmon.is_invalid() {
            return None;
        }
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut info).as_bool() {
            return None;
        }
        let mut dpi_x = 96u32;
        let mut dpi_y = 96u32;
        let _ = GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        let scale = if dpi_x >= 96 {
            f64::from(dpi_x) / 96.0
        } else {
            1.0
        };
        let r = info.rcWork;
        let w = (r.right - r.left).max(1) as u32;
        let h = (r.bottom - r.top).max(1) as u32;
        Some(TargetMonitor {
            work_left: r.left,
            work_top: r.top,
            work_width: w,
            work_height: h,
            scale_factor: scale,
        })
    }
}

pub fn client_size(raw: isize) -> Option<(i32, i32)> {
    let hwnd = HWND(raw as _);
    let mut rc = RECT::default();
    // SAFETY: `hwnd` is a live top-level window owned by the wizard thread.
    unsafe { GetClientRect(hwnd, &mut rc).ok()? };
    let w = rc.right - rc.left;
    let h = rc.bottom - rc.top;
    (w > 0 && h > 0).then_some((w, h))
}

pub fn fit_physical_size(
    cur_phys_w: i32,
    cur_phys_h: i32,
    cur_css_w: f64,
    cur_css_h: f64,
    target_css_w: f64,
    target_css_h: f64,
) -> Option<(i32, i32)> {
    if cur_phys_w <= 0
        || cur_phys_h <= 0
        || !cur_css_w.is_finite()
        || !cur_css_h.is_finite()
        || cur_css_w < 100.0
        || cur_css_h < 100.0
    {
        return None;
    }
    if (cur_css_w - target_css_w).abs() <= 2.0 && (cur_css_h - target_css_h).abs() <= 2.0 {
        return None;
    }
    let want_w = ((cur_phys_w as f64) * (target_css_w / cur_css_w))
        .round()
        .clamp(420.0, 2400.0) as i32;
    let want_h = ((cur_phys_h as f64) * (target_css_h / cur_css_h))
        .round()
        .clamp(280.0, 1600.0) as i32;
    if (want_w - cur_phys_w).abs() <= 2 && (want_h - cur_phys_h).abs() <= 2 {
        return None;
    }
    Some((want_w, want_h))
}

pub fn resize_and_center_client(
    raw: isize,
    want_client_w: i32,
    want_client_h: i32,
    recenter: bool,
) {
    let hwnd = HWND(raw as _);
    unsafe {
        let mut wr = RECT::default();
        let mut cr = RECT::default();
        if GetWindowRect(hwnd, &mut wr).is_err() || GetClientRect(hwnd, &mut cr).is_err() {
            return;
        }
        let frame_w = (wr.right - wr.left) - (cr.right - cr.left);
        let frame_h = (wr.bottom - wr.top) - (cr.bottom - cr.top);
        let outer_w = (want_client_w + frame_w).max(1);
        let outer_h = (want_client_h + frame_h).max(1);

        let (outer_w, outer_h, x, y, flags) = {
            let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !hmon.is_invalid() && GetMonitorInfoW(hmon, &mut info).as_bool() {
                let work = info.rcWork;
                let ww = (work.right - work.left).max(1);
                let wh = (work.bottom - work.top).max(1);
                let clamped_w = outer_w.min((ww - 24).max(320));
                let clamped_h = outer_h.min((wh - 24).max(240));
                if recenter {
                    (
                        clamped_w,
                        clamped_h,
                        work.left + (ww - clamped_w) / 2,
                        work.top + (wh - clamped_h) / 2,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    )
                } else {
                    (
                        clamped_w,
                        clamped_h,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                    )
                }
            } else {
                (
                    outer_w,
                    outer_h,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                )
            }
        };
        let _ = SetWindowPos(hwnd, None, x, y, outer_w, outer_h, flags);
    }
}

pub fn style_window(raw: isize, dark: bool) {
    let hwnd = HWND(raw as _);
    let dark_val: u32 = u32::from(dark);
    // SAFETY: The window handle is live for the duration of these synchronous DWM calls.
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &DWMWCP_ROUND as *const _ as *const c_void,
            size_of_val(&DWMWCP_ROUND) as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_val as *const _ as *const c_void,
            size_of_val(&dark_val) as u32,
        );
    }
}

fn medium_shell() -> windows::core::Result<bool> {
    unsafe {
        let mut pid = 0;
        let hwnd = GetShellWindow();
        if hwnd.is_invalid() || GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0 || pid == 0 {
            return Ok(false);
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?;
        let mut token = HANDLE::default();
        let opened = OpenProcessToken(process, TOKEN_QUERY, &mut token);
        let _ = CloseHandle(process);
        opened?;
        let mut buf = [0u64; 32];
        let mut len = 0;
        let result = GetTokenInformation(
            token,
            TokenIntegrityLevel,
            Some(buf.as_mut_ptr().cast()),
            size_of_val(&buf) as u32,
            &mut len,
        );
        let _ = CloseHandle(token);
        result?;
        let label = &*buf.as_ptr().cast::<TOKEN_MANDATORY_LABEL>();
        Ok(IsWellKnownSid(label.Label.Sid, WinMediumLabelSid).as_bool())
    }
}

pub fn launch() -> bool {
    let Some(app) = verified_installed_exe() else {
        return false;
    };
    let Some(dir) = app.parent() else {
        return false;
    };
    match elevated() {
        Ok(false) => return Command::new(&app).current_dir(dir).spawn().is_ok(),
        Ok(true) if medium_shell().unwrap_or(false) => {}
        _ => return false,
    }
    let Some(root) = folder(&FOLDERID_Windows) else {
        return false;
    };
    Command::new(root.join("explorer.exe"))
        .current_dir(root)
        .arg(app)
        .spawn()
        .is_ok()
}

pub fn elevated_blocked() {
    let text = match system_language() {
        "ko" => "PDF 툴킷은 현재 사용자 계정 전용으로 설치됩니다.\n'관리자 권한으로 실행' 없이 일반 권한으로 다시 실행해 주세요.",
        "zh-CN" => "PDF Toolkit 仅为当前用户账户安装。\n请勿使用管理员权限，以普通用户权限重新运行安装程序。",
        "zh-TW" => "PDF Toolkit 僅為目前使用者帳戶安裝。\n請勿使用系統管理員權限，改以一般權限重新執行安裝程式。",
        "ja" => "PDF Toolkit は現在のユーザーアカウント専用にインストールされます。\n管理者権限を使わず通常の権限で再度実行してください。",
        _ => "PDF Toolkit installs for the current user account only.\nPlease run the installer normally without Administrator privileges.",
    };
    unsafe {
        let _ = MessageBoxW(
            None,
            &HSTRING::from(text),
            w!("PDF Toolkit"),
            MB_OK | MB_ICONERROR,
        );
    }
}

pub fn unavailable() {
    let text = match system_language() {
        "ko" => "설치 화면을 열 수 없습니다. WebView2 런타임과 임시 폴더 권한을 확인해 주세요.",
        "zh-CN" => "无法打开安装窗口。请检查 WebView2 运行时和临时文件夹权限。",
        "zh-TW" => "無法開啟安裝視窗。請檢查 WebView2 執行階段與暫存資料夾權限。",
        "ja" => {
            "セットアップを開けません。WebView2 ランタイムと一時フォルダーの権限をご確認ください。"
        }
        _ => "Cannot open setup. Check the WebView2 Runtime and temporary folder permissions.",
    };
    unsafe {
        let _ = MessageBoxW(
            None,
            &HSTRING::from(text),
            w!("PDF Toolkit"),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webview_profile_cleanup_and_isolation() {
        let one = TempDir::webview().unwrap();
        let two = TempDir::webview().unwrap();
        let path = one.path().to_owned();
        assert_ne!(path, two.path());
        fs::create_dir(path.join("profile")).unwrap();
        fs::write(path.join("profile").join("data"), b"preview").unwrap();
        drop(one);
        assert!(!path.exists());
        assert!(two.path().is_dir());
    }

    #[test]
    fn reject_non_local_ancestors() {
        for path in [
            r"relative",
            r"C:temp",
            r"\\remote\temp",
            r"\\?\C:\Temp",
            r"C:\..\Temp",
        ] {
            assert!(PinnedDir::ancestors(Path::new(path)).is_err());
        }
    }

    #[test]
    fn staged_payload_stays_locked_and_is_removed_by_identity() {
        let mut dir = TempDir::staging().unwrap();
        let root = dir.path().to_owned();
        let path = dir.payload_path();
        drop(dir.create_payload().unwrap());
        let image = dir.lock_payload().unwrap();
        let launch_guard = dir.lock_payload().unwrap();
        assert!(OpenOptions::new().write(true).open(&path).is_err());
        assert!(fs::remove_file(&path).is_err());
        assert!(fs::rename(&root, root.with_extension("other")).is_err());
        drop((image, launch_guard, dir));
        assert!(!root.exists());
    }

    #[test]
    fn payload_replacement_stops_launch_and_cleanup() {
        for check_launch in [true, false] {
            let mut dir = TempDir::staging().unwrap();
            let root = dir.path().to_owned();
            let original = root.join("original");
            let path = dir.payload_path();
            drop(dir.create_payload().unwrap());
            fs::rename(&path, &original).unwrap();
            fs::write(&path, []).unwrap();
            if check_launch {
                assert_eq!(
                    dir.lock_payload().unwrap_err().kind(),
                    io::ErrorKind::InvalidData
                );
            }
            drop(dir);
            assert!(path.exists() && original.exists());
            fs::remove_file(&path).unwrap();
            fs::remove_file(&original).unwrap();
            fs::remove_dir(&root).unwrap();
        }
    }

    #[test]
    fn language_maps_supported_locales() {
        for (id, code) in [
            (0x0412, "ko"),
            (0x0409, "en"),
            (0x0804, "zh-CN"),
            (0x0404, "zh-TW"),
            (0x0c04, "zh-TW"),
            (0x0411, "ja"),
            (0x0407, "en"),
        ] {
            assert_eq!(language(id), code);
        }
    }

    #[test]
    fn compress_command_prefers_sibling_cli_and_always_preserves_text() {
        let dir = TempDir::webview().unwrap();
        let app = dir.path().join(MAIN_EXE);
        fs::write(&app, b"exe").unwrap();
        let fallback = build_compress_command(&app);
        assert!(fallback.contains("--headless-compress \"%1\""));
        assert!(matches_command_exe(&fallback, &app));

        let cli = dir.path().join(CLI_EXE);
        fs::write(&cli, b"cli").unwrap();
        let preferred = build_compress_command(&app);
        assert!(preferred.contains("compress --preserve-text \"%1\""));
        assert!(matches_command_exe(&preferred, &cli));
        assert!(!preferred.contains("allow-raster"));
    }

    #[test]
    fn fit_physical_size_corrects_dpi_mismatch_for_640x420() {
        assert_eq!(
            fit_physical_size(640, 420, 640.0, 420.0, 640.0, 420.0),
            None
        );
        assert_eq!(
            fit_physical_size(960, 630, 640.0, 420.0, 640.0, 420.0),
            None
        );
        assert_eq!(
            fit_physical_size(960, 630, 960.0, 630.0, 640.0, 420.0),
            Some((640, 420))
        );
        assert_eq!(
            fit_physical_size(1280, 840, 640.0, 420.0, 640.0, 420.0),
            None
        );
        assert_eq!(fit_physical_size(0, 420, 640.0, 420.0, 640.0, 420.0), None);
    }

    #[test]
    fn target_monitor_scales_and_centers_multi_monitor_coords() {
        let m100 = TargetMonitor {
            work_left: -2560,
            work_top: 0,
            work_width: 2560,
            work_height: 1400,
            scale_factor: 1.0,
        };
        assert_eq!(m100.physical_size(640.0, 420.0), (640, 420));
        assert_eq!(m100.centered_position(640, 420), (-1600, 490));

        let m150 = TargetMonitor {
            work_left: 0,
            work_top: 0,
            work_width: 3840,
            work_height: 2100,
            scale_factor: 1.5,
        };
        assert_eq!(m150.physical_size(640.0, 420.0), (960, 630));
        assert_eq!(m150.centered_position(960, 630), (1440, 735));

        let small_hidpi = TargetMonitor {
            work_left: 0,
            work_top: 0,
            work_width: 1366,
            work_height: 768,
            scale_factor: 2.0,
        };
        assert_eq!(small_hidpi.physical_size(640.0, 420.0), (1280, 744));
    }

    #[test]
    fn local_disk_path_rejects_unc_and_traversal() {
        assert!(is_local_disk_path(Path::new(
            r"C:\Users\Alex\AppData\Local\PDF Toolkit"
        )));
        for bad in [
            r"\\server\share\PDF Toolkit",
            r"relative\path",
            r"C:\Users\..\Admin\PDF Toolkit",
            r"\\?\C:\Users\Alex\PDF Toolkit",
        ] {
            assert!(!is_local_disk_path(Path::new(bad)), "should reject {bad}");
        }
    }

    #[test]
    fn create_shortcut_writes_valid_lnk_in_temp() {
        let dir = TempDir::webview().unwrap();
        let target = std::env::current_exe().unwrap();
        let link = dir.path().join("PDFToolkitTest.lnk");
        create_shortcut(&link, &target).unwrap();
        let meta = fs::metadata(&link).unwrap();
        assert!(meta.len() > 100);
        let other = dir.path().join("other.exe");
        assert!(owned_shortcut(&link, &target).unwrap());
        assert!(!owned_shortcut(&link, &other).unwrap());
        sync_shortcut(&link, &other, false).unwrap();
        assert_eq!(
            sync_shortcut(&link, &other, true).unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
        assert!(owned_shortcut(&link, &target).unwrap());
        sync_shortcut(&link, &target, false).unwrap();
        assert!(!link.exists());
    }
}
