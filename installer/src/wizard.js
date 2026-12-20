(() => {
  const labels = {
    ko: {
      subtitle: "Windows 설치 마법사",
      title: "PDF 툴킷",
      trust: "PDF 처리는 100% 오프라인 · PC 내부 처리",
      newer: "이미 더 높은 버전이 설치되어 있습니다.",
      intro: "PDF 합치기, 글자 유지 용량 줄이기, 페이지 정리와\n비밀번호 보호를 내 컴퓨터에서 바로 실행하세요.",
      upgrade: "기존 설정을 유지하면서 새 버전으로 업데이트합니다.",
      deskTitle: "바탕 화면 바로가기 만들기",
      deskDesc: "바탕 화면에서 바로 PDF 툴킷을 열 수 있습니다.",
      menuTitle: "PDF 파일 우클릭 메뉴 추가",
      menuDesc: "탐색기에서 바로 용량 줄이기(글자 유지) · 앱 열기",
      pathLabel: "설치 폴더",
      install: "설치하기",
      update: "업데이트",
      reinstall: "다시 설치",
      close: "닫기",
      verify: "설치 파일 무결성을 확인하고 있습니다…",
      installing: "PDF 툴킷을 설치하고 있습니다…",
      options: "바로가기 및 탐색기 옵션을 적용하고 있습니다…",
      busy: "설치 중…",
      done: "설치가 완료되었습니다.",
      hint: "시작 메뉴에서 PDF 툴킷을 열어 바로 사용할 수 있습니다.",
      launch: "PDF 툴킷 열기",
      launchError: "시작 메뉴에서 PDF 툴킷을 열어 주세요.",
      failed: "설치하지 못했습니다. 실행 중인 PDF 툴킷을 닫고 다시 시도하세요.",
      integrity: "설치 파일이 손상되었습니다. 다시 다운로드해 주세요.",
      optionsError: "설치는 끝났지만 선택한 옵션을 적용하지 못했습니다.",
      retry: "다시 시도",
      cancelled: "설치를 취소했습니다.",
      legal: "현재 Windows 사용자 계정(HKCU)에만 설치됩니다. 모든 PDF 처리는 이 PC 내부에서만 이루어지며 GNU GPL 3.0에 따라 배포됩니다.",
    },
    en: {
      subtitle: "Windows Setup",
      title: "PDF Toolkit",
      trust: "PDF processing is 100% offline",
      newer: "A newer version is already installed.",
      intro: "Merge PDFs & images, reduce file size while keeping text,\norganize pages, and protect files locally on Windows.",
      upgrade: "Updates to the new version while preserving your preferences.",
      deskTitle: "Create a desktop shortcut",
      deskDesc: "Launch PDF Toolkit directly from your desktop.",
      menuTitle: "Add PDF right-click menu",
      menuDesc: "Reduce size (keep text) or open directly from Explorer.",
      pathLabel: "Install folder",
      install: "Install",
      update: "Update",
      reinstall: "Reinstall",
      close: "Close",
      verify: "Verifying installer integrity…",
      installing: "Installing PDF Toolkit…",
      options: "Applying shortcuts and Explorer menu…",
      busy: "Installing…",
      done: "Installation complete",
      hint: "PDF Toolkit is ready in your Start menu.",
      launch: "Open PDF Toolkit",
      launchError: "Open PDF Toolkit from the Start menu.",
      failed: "Close PDF Toolkit if it is running and try again.",
      integrity: "The installer file is damaged. Please download it again.",
      optionsError: "Installed, but setup options could not be applied.",
      retry: "Try again",
      cancelled: "Installation cancelled",
      legal: "Installs for this Windows account only. All PDF files stay on this PC. Distributed under GNU GPL 3.0.",
    },
    ja: {
      subtitle: "Windows セットアップ",
      title: "PDF Toolkit",
      trust: "完全オフライン · PC内で完結",
      newer: "より新しいバージョンがすでにインストールされています。",
      intro: "PDFと画像の結合、文字を保った圧縮、ページ整理、\nパスワード保護をすべてローカルで実行できます。",
      upgrade: "既存の設定を保ったまま新しいバージョンに更新します。",
      deskTitle: "デスクトップにショートカットを作成",
      deskDesc: "デスクトップからすぐ起動できます。",
      menuTitle: "PDF右クリックメニューを追加",
      menuDesc: "エクスプローラーから文字維持圧縮・アプリ起動。",
      pathLabel: "インストール先",
      install: "インストール",
      update: "更新",
      reinstall: "再インストール",
      close: "閉じる",
      verify: "インストールファイルを確認しています…",
      installing: "PDF Toolkit をインストールしています…",
      options: "オプションを適用しています…",
      busy: "インストール中…",
      done: "インストールが完了しました。",
      hint: "スタートメニューからすぐに開けます。",
      launch: "PDF Toolkit を開く",
      launchError: "スタートメニューから PDF Toolkit を開いてください。",
      failed: "アプリを閉じて、もう一度お試しください。",
      integrity: "インストーラーを再ダウンロードしてください。",
      optionsError: "インストールは完了しましたが、オプションの適用に失敗しました。",
      retry: "再試行",
      cancelled: "インストールがキャンセルされました。",
      legal: "現在の Windows アカウントのみにインストールします。ファイルは PC 外に送信されず、GNU GPL 3.0 で配布されています。",
    },
    "zh-CN": {
      subtitle: "Windows 安装向导",
      title: "PDF Toolkit",
      trust: "完全离线 · 文件仅在本机处理",
      newer: "已安装更高版本。",
      intro: "在本地快速完成 PDF 与图片合并、保留文字压缩、\n页面整理与密码保护。",
      upgrade: "保留现有偏好设置并更新到新版本。",
      deskTitle: "创建桌面快捷方式",
      deskDesc: "可直接从桌面打开 PDF Toolkit。",
      menuTitle: "添加 PDF 右键菜单",
      menuDesc: "在资源管理器中直接保留文字压缩或打开。",
      pathLabel: "安装位置",
      install: "安装",
      update: "更新",
      reinstall: "重新安装",
      close: "关闭",
      verify: "正在校验安装文件…",
      installing: "正在安装 PDF Toolkit…",
      options: "正在应用所选设置…",
      busy: "正在安装…",
      done: "安装完成",
      hint: "可从开始菜单打开 PDF Toolkit。",
      launch: "打开 PDF Toolkit",
      launchError: "请从开始菜单打开 PDF Toolkit。",
      failed: "请先关闭 PDF Toolkit 后重试。",
      integrity: "安装文件已损坏，请重新下载。",
      optionsError: "安装完成，但未能应用所选设置。",
      retry: "重试",
      cancelled: "安装已取消",
      legal: "仅为当前 Windows 账户安装。所有文件均在本机处理，并依据 GNU GPL 3.0 许可证发布。",
    },
    "zh-TW": {
      subtitle: "Windows 安裝精靈",
      title: "PDF Toolkit",
      trust: "完全離線 · 檔案僅在本機處理",
      newer: "已安裝較新版本。",
      intro: "在本機快速完成 PDF 與圖片合併、保留文字壓縮、\n頁面整理與密碼保護。",
      upgrade: "保留現有偏好設定並更新至新版本。",
      deskTitle: "建立桌面捷徑",
      deskDesc: "可直接從桌面開啟 PDF Toolkit。",
      menuTitle: "新增 PDF 右鍵選單",
      menuDesc: "在檔案總管中直接保留文字壓縮或開啟。",
      pathLabel: "安裝資料夾",
      install: "安裝",
      update: "更新",
      reinstall: "重新安裝",
      close: "關閉",
      verify: "正在驗證安裝檔案…",
      installing: "正在安裝 PDF Toolkit…",
      options: "正在套用選項…",
      busy: "正在安裝…",
      done: "安裝完成",
      hint: "可從開始功能表開啟 PDF Toolkit。",
      launch: "開啟 PDF Toolkit",
      launchError: "請從開始功能表開啟 PDF Toolkit。",
      failed: "請先關閉 PDF Toolkit 後再重試。",
      integrity: "安裝檔案已損毀，請重新下載。",
      optionsError: "安裝完成，但無法套用選項。",
      retry: "重試",
      cancelled: "安裝已取消",
      legal: "僅為目前 Windows 帳戶安裝。所有檔案只在本機處理，並依 GNU GPL 3.0 授權發布。",
    },
  };

  const $ = (id) => document.getElementById(id);
  const d = labels[boot.lang] || labels.en;
  document.documentElement.lang = boot.lang;
  document.documentElement.setAttribute("data-theme", boot.theme === "dark" ? "dark" : "light");

  const send = (action, fields = {}) =>
    window.ipc.postMessage(JSON.stringify({ action, ...fields }));

  const close = $("close");
  const go = $("btn-go");
  const pathEl = $("path");
  const progress = $("progress");
  const installed = boot.installedVersion;
  const same = installed === boot.version || installed === boot.version + ".0";

  $("subtitle").textContent = d.subtitle;
  $("title").textContent = d.title;
  $("trust").textContent = d.trust;
  $("path-label").textContent = d.pathLabel;
  $("version").textContent =
    installed && !same && !boot.newerInstalled
      ? "v" + installed + " → " + boot.version
      : "v" + boot.version;
  close.setAttribute("aria-label", d.close);
  pathEl.title = pathEl.textContent = boot.path;
  $("legal").textContent = d.legal;
  $("back").textContent = d.close;
  $("license").onclick = () => document.querySelector("dialog").showModal();

  const option = (id, titleText, descText, initial) => {
    const el = $(id);
    el.querySelector("strong").textContent = titleText;
    el.querySelector("small").textContent = descText;
    el.setAttribute("aria-pressed", String(initial));
    const on = () => el.getAttribute("aria-pressed") === "true";
    el.onclick = () => el.setAttribute("aria-pressed", String(!on()));
    return on;
  };

  const desktop = option("o-desk", d.deskTitle, d.deskDesc, boot.desktopShortcut);
  const explorerMenu = option("o-menu", d.menuTitle, d.menuDesc, boot.explorerMenu);

  let stage = "start";
  function render(next, code = 0) {
    stage = next;
    const busy = ["verify", "installing", "options"].includes(next);
    const ready = next === "start";
    const done = next === "done" || next === "launchError";
    const problem = next === "optionsError";
    const fatal = next === "integrity" || next === "missing" || next === "newer";
    const choices = ready || problem;

    close.disabled = busy;
    go.disabled = busy;
    $("s-start").hidden = !choices;
    progress.hidden = choices;
    progress.dataset.kind = busy ? "busy" : done ? "done" : "error";
    const meter = progress.querySelector(".meter");
    meter.setAttribute("aria-label", d.busy);
    meter.hidden = !busy;
    $("phase").textContent = busy
      ? d[next]
      : done
        ? d.hint
        : code
          ? "Windows · " + code
          : d[next] || d.failed;
    $("message").textContent = ready
      ? installed
        ? d.upgrade
        : d.intro
      : busy
        ? d.busy
        : fatal
          ? next === "newer"
            ? d.newer
            : d.integrity
          : d[next] || d.failed;
    go.textContent = busy
      ? d.busy
      : ready
        ? same
          ? d.reinstall
          : installed
            ? d.update
            : d.install
        : done
          ? d.launch
          : fatal
            ? d.close
            : d.retry;
    if (!busy && !ready) go.focus();
  }

  go.onclick = () => {
    if (go.disabled) return;
    if (stage === "done" || stage === "launchError") return send("launch");
    if (stage === "integrity" || stage === "missing" || stage === "newer") return send("close");
    const retry = stage === "optionsError";
    render(retry ? "options" : "verify");
    send(retry ? "retryOptions" : "install", {
      desktopShortcut: desktop(),
      explorerMenu: explorerMenu(),
    });
  };
  close.onclick = () => send("close");
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !close.disabled && !document.querySelector("dialog").open) {
      send("close");
    }
  });
  document.addEventListener("mousedown", (e) => {
    if (e.button === 0 && e.target.closest("#drag,#stage-drag") && !e.target.closest("button")) {
      send("drag");
    }
  });

  window.setupUpdate = render;
  window.recheckFit = () => send("fitSize", { cssWidth: innerWidth, cssHeight: innerHeight });
  window.addEventListener("resize", window.recheckFit);
  render(boot.newerInstalled ? "newer" : "start");
  requestAnimationFrame(window.recheckFit);
})();
