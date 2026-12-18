import { DiskNode, DrivePreset } from '../types/disk';
import { classifyExtension } from '../utils/filterParser';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

let seedId = 1;

function f(name: string, sizeBytes: number, modifiedDaysAgo: number, parentPath: string): DiskNode {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  return {
    id: `seed-${seedId++}`,
    name,
    path: `${parentPath}/${name}`,
    size: Math.round(sizeBytes),
    isDir: false,
    modifiedDaysAgo,
    extension: ext,
    category: classifyExtension(ext),
    fileCount: 1,
  };
}

function d(name: string, parentPath: string, buildChildren: (dirPath: string) => DiskNode[]): DiskNode {
  const fullPath = parentPath ? `${parentPath}/${name}` : name;
  const children = buildChildren(fullPath).sort((a, b) => b.size - a.size);
  const size = children.reduce((acc, c) => acc + c.size, 0);
  const fileCount = children.reduce((acc, c) => acc + (c.isDir ? c.fileCount : 1), 0);
  const modifiedDaysAgo = children.length > 0 ? Math.min(...children.map((c) => c.modifiedDaysAgo)) : 1;
  const dominantCategory = children[0]?.category ?? 'other';
  return {
    id: `seed-${seedId++}`,
    name,
    path: fullPath,
    size,
    isDir: true,
    modifiedDaysAgo,
    extension: '',
    category: dominantCategory,
    fileCount,
    children,
  };
}

export const MACOS_PRESET: DrivePreset = {
  id: 'macos',
  label: 'Macintosh HD (/Users/alex)',
  osName: 'macOS Sequoia · APFS',
  totalCapacityBytes: Math.round(512 * GB),
  freeBytes: Math.round(138.4 * GB),
  root: d('Macintosh HD', '', (root) => [
    d('Users', root, (pUsers) => [
      d('alex', pUsers, (pHome) => [
        d('Library', pHome, (pLib) => [
          d('Containers', pLib, (pCont) => [
            d('com.docker.docker', pCont, (pDocker) => [
              d('Data', pDocker, (pData) => [
                d('vms', pData, (pVms) => [
                  d('0', pVms, (pZero) => [
                    d('data', pZero, (pVmData) => [
                      f('Docker.raw', 44.6 * GB, 2, pVmData),
                    ]),
                    f('vms-console.log', 1.8 * GB, 1, pZero),
                  ]),
                ]),
              ]),
            ]),
            d('com.tencent.xinWeChat', pCont, (pWx) => [
              d('Data', pWx, (pWxData) => [
                d('Library', pWxData, (pWxLib) => [
                  d('Application Support', pWxLib, (pWxApp) => [
                    f('MessageTemp_2025_VideoCache.mp4', 8.4 * GB, 45, pWxApp),
                    f('ChatImageArchive.db', 6.2 * GB, 3, pWxApp),
                  ]),
                ]),
              ]),
            ]),
          ]),
          d('Developer', pLib, (pDev) => [
            d('Xcode', pDev, (pXcode) => [
              d('DerivedData', pXcode, (pDD) => [
                d('TinyDiskMac-Build', pDD, (pBuildRoot) => [
                  d('Build', pBuildRoot, (pBuild) => [
                    d('Intermediates.noindex', pBuild, (pInter) => [
                      f('TinyDiskMac-BuildArtifacts.pack', 14.2 * GB, 5, pInter),
                    ]),
                  ]),
                  d('Index.noindex', pBuildRoot, (pIdx) => [
                    f('iOS_Simulator_IndexStore.db', 9.6 * GB, 18, pIdx),
                  ]),
                ]),
              ]),
              d('iOS DeviceSupport', pXcode, (pDS) => [
                f('iOS_18.2_Symbols_Arm64e.dmg', 11.4 * GB, 110, pDS),
                f('iOS_17.5_Symbols_Legacy.dmg', 8.9 * GB, 260, pDS),
              ]),
            ]),
          ]),
          d('Caches', pLib, (pCache) => [
            f('Homebrew_Downloads_Archive.tar.gz', 5.8 * GB, 64, pCache),
            f('pnpm-store-v3-pack.tar', 7.3 * GB, 12, pCache),
            f('Spotify_Offline_Audio.cache', 4.1 * GB, 4, pCache),
          ]),
        ]),
        d('Movies', pHome, (pMov) => [
          d('Final Cut Backups', pMov, (pFcp) => [
            f('ProductLaunch_4K_ProRes422.mov', 32.5 * GB, 14, pFcp),
            f('Studio_B_Roll_Raw_60fps.mp4', 18.7 * GB, 29, pFcp),
            f('RenderProxy_Cache_01.mov', 9.4 * GB, 95, pFcp),
          ]),
          f('WWDC_Keynote_Offline.mp4', 4.8 * GB, 180, pMov),
        ]),
        d('Workspace', pHome, (pWs) => [
          d('rust-desktop-apps', pWs, (pRust) => [
            d('target', pRust, (pTarget) => [
              f('debug-incremental-deps.rlib', 12.6 * GB, 1, pTarget),
              f('llvm-bitcode-cache.rmeta', 5.1 * GB, 7, pTarget),
            ]),
            f('tinydisk-macos-arm64.dmg', 1.4 * MB, 0, pRust),
          ]),
          d('web-monorepo', pWs, (pWeb) => [
            d('node_modules', pWeb, (pNm) => [
              f('electron-darwin-arm64-chromium.zip', 3.4 * GB, 40, pNm),
              f('turbo-build-cache.pack', 4.9 * GB, 6, pNm),
            ]),
          ]),
          d('ai-local-models', pWs, (pAi) => [
            f('qwen2.5-coder-14b-q4_k_m.dat', 16.8 * GB, 35, pAi),
            f('whisper-large-v3-turbo.dat', 3.1 * GB, 52, pAi),
          ]),
        ]),
        d('Downloads', pHome, (pDl) => [
          f('macOS_15.3_Universal_Installer.pkg', 13.6 * GB, 88, pDl),
          f('Blender_4.3_Assets_Bundle.zip', 6.4 * GB, 21, pDl),
          f('Blender_4.3_Assets_Bundle (1).zip', 6.4 * GB, 75, pDl),
          f('DesignSystem_Master_2026.psd', 2.9 * GB, 9, pDl),
          f('Quarterly_Audit_Report.pdf', 420 * MB, 15, pDl),
          d('Archive_Temp_Empty', pDl, () => []),
        ]),
      ]),
    ]),
    d('Applications', root, (pApps) => [
      f('Xcode.app', 24.8 * GB, 60, pApps),
      f('Final Cut Pro.app', 6.9 * GB, 120, pApps),
      f('Blender.app', 3.2 * GB, 45, pApps),
      f('Docker.app', 2.6 * GB, 19, pApps),
    ]),
    d('System', root, (pSys) => [
      d('VolumesData', pSys, (pVol) => [
        f('APFS_Local_TimeMachine_Snapshot.dat', 26.4 * GB, 8, pVol),
        f('SleepImage_Swapfile0.sys', 12.0 * GB, 0, pVol),
        f('Spotlight_CoreIndex_V100.db', 4.3 * GB, 1, pVol),
      ]),
    ]),
  ]),
};

export const WINDOWS_PRESET: DrivePreset = {
  id: 'windows',
  label: 'Windows (C:)',
  osName: 'Windows 11 Pro · NTFS',
  totalCapacityBytes: Math.round(1024 * GB),
  freeBytes: Math.round(284.0 * GB),
  root: d('Windows (C:)', '', (root) => [
    d('Program Files (x86)', root, (pPf86) => [
      d('Steam', pPf86, (pSteam) => [
        d('steamapps', pSteam, (pApps) => [
          d('common', pApps, (pCommon) => [
            d('Cyberpunk 2077', pCommon, (pCp) => [
              d('archive', pCp, (pArc) => [
                d('pc', pArc, (pPc) => [
                  d('content', pPc, (pContent) => [
                    d('ep1_nightcity', pContent, (pEp1) => [
                      f('archive_pc_ep1_content.rar', 52.4 * GB, 34, pEp1),
                    ]),
                    f('basegame_4_nightcity_tex.rar', 34.8 * GB, 90, pContent),
                  ]),
                ]),
              ]),
            ]),
            d('Baldur Gate 3', pCommon, (pBg) => [
              d('Data', pBg, (pBgData) => [
                f('Gustav_Textures_Ultra.pak.zip', 64.2 * GB, 120, pBgData),
                f('Localization_Voice_Full.mp3', 21.6 * GB, 120, pBgData),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]),
    d('Users', root, (pUsers) => [
      d('Admin', pUsers, (pAdmin) => [
        d('AppData', pAdmin, (pApp) => [
          d('Local', pApp, (pLoc) => [
            d('Docker', pLoc, (pWsl) => [
              f('ext4.vhdx', 68.5 * GB, 1, pWsl),
            ]),
            d('Temp', pLoc, (pTmp) => [
              f('Adobe_Premiere_MediaCache.cache', 19.4 * GB, 17, pTmp),
              f('Chrome_CrashReports_Dump.log', 4.7 * GB, 42, pTmp),
              f('WinGet_Installer_Old.msi', 3.8 * GB, 140, pTmp),
            ]),
            d('JetBrains', pLoc, (pJb) => [
              f('RustRover2026_IndexCache.dat', 8.9 * GB, 3, pJb),
            ]),
          ]),
        ]),
        d('Videos', pAdmin, (pVid) => [
          f('OBS_4K60_Gameplay_Raw_01.mkv', 41.2 * GB, 11, pVid),
          f('OBS_4K60_Gameplay_Raw_02.mkv', 29.8 * GB, 25, pVid),
          f('Tutorial_Final_Export.mp4', 7.4 * GB, 5, pVid),
        ]),
        d('Projects', pAdmin, (pProj) => [
          d('tauri-tinydisk', pProj, (pTauri) => [
            d('target', pTauri, (pTarget) => [
              f('x86_64-pc-windows-msvc-deps.rlib', 11.2 * GB, 0, pTarget),
            ]),
            f('tinydisk-win-x64.exe', 1.35 * MB, 0, pTauri),
          ]),
          d('unreal-prototype', pProj, (pUe) => [
            f('DerivedDataCache_Shared.dat', 27.6 * GB, 48, pUe),
            f('StarterContent_Nanite.blend', 14.3 * GB, 60, pUe),
          ]),
        ]),
        d('Downloads', pAdmin, (pDl) => [
          f('Win11_24H2_Enterprise_x64.iso', 6.8 * GB, 210, pDl),
          f('Win11_24H2_Enterprise_x64_Backup.iso', 6.8 * GB, 290, pDl),
          f('CUDA_12.6_Win11_Local.exe', 4.2 * GB, 75, pDl),
          f('Dataset_Training_Shards.7z', 15.6 * GB, 33, pDl),
          d('Unpacked_Old_Cache', pDl, () => []),
        ]),
      ]),
    ]),
    d('Windows', root, (pWin) => [
      d('WinSxS', pWin, (pSxs) => [
        f('ComponentStore_ManifestBackup.cab', 18.9 * GB, 30, pSxs),
        f('UpdateRollback_Payload.cab', 9.2 * GB, 95, pSxs),
      ]),
      d('SoftwareDistribution', pWin, (pSd) => [
        f('WindowsUpdate_DownloadCache.cab', 8.4 * GB, 22, pSd),
      ]),
      d('System32', pWin, (pS32) => [
        f('DriverStore_FileRepository.sys', 14.6 * GB, 14, pS32),
      ]),
    ]),
    f('hiberfil.sys', 25.6 * GB, 0, root),
    f('pagefile.sys', 16.0 * GB, 0, root),
  ]),
};

export const DRIVE_PRESETS: Record<'macos' | 'windows', DrivePreset> = {
  macos: MACOS_PRESET,
  windows: WINDOWS_PRESET,
};
