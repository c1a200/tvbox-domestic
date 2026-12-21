import { sharedStyles } from './shared-styles';
import { sharedUi } from './shared-ui';

export const adminHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>TVBox 源聚合器 - 管理控制台</title>
<style>
${sharedStyles}

/* Admin-specific: action bar in header */
.agg-bar{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
  margin-top:16px;
  padding:12px 16px;
  background:var(--surface);
  border:1px solid var(--border);
  border-radius:6px;
  font-family:var(--mono);
  font-size:0.75rem;
  color:var(--text-dim);
}

.agg-bar .status-text{font-family:var(--mono);font-size:0.75rem;color:var(--text-dim)}
.agg-bar .status-text.success{color:var(--green)}
.agg-bar .status-text.error{color:var(--red)}

/* Inline form label */
.form-label{
  font-family:var(--mono);
  font-size:0.65rem;
  color:var(--text-dim);
  text-transform:uppercase;
  letter-spacing:0.1em;
  display:block;
  margin-bottom:4px;
}

/* Name transform grid */
.nt-grid{
  display:grid;
  grid-template-columns:1fr 1fr;
  gap:10px;
  margin-bottom:10px;
}

.nt-input{
  width:100%;
  font-family:var(--mono);
  font-size:0.8rem;
  padding:8px 12px;
  background:var(--bg);
  border:1px solid var(--border);
  border-radius:4px;
  color:var(--text-bright);
  outline:none;
  transition:border-color 0.2s;
}

.nt-input:focus{border-color:var(--green)}

.nt-textarea{
  width:100%;
  min-height:60px;
  font-family:var(--mono);
  font-size:0.75rem;
  padding:8px 12px;
  background:var(--bg);
  border:1px solid var(--border);
  border-radius:4px;
  color:var(--text-bright);
  resize:vertical;
  outline:none;
}

.nt-textarea:focus{border-color:var(--green)}

/* Client authentication and source distribution */
.credential-policy-box{padding:12px;background:var(--bg);border:1px solid var(--border);border-radius:6px}
.credential-inline{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.credential-help{font-size:0.78rem;color:var(--text-secondary);line-height:1.55;margin-top:8px}
.credential-status{font-family:var(--mono);font-size:0.72rem;color:var(--text-dim)}
.credential-platform-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px;margin-top:10px}
.credential-platform-grid label{display:flex;align-items:center;gap:6px;padding:6px 8px;background:var(--surface);border:1px solid var(--border);border-radius:4px;font-size:0.8rem;color:var(--text-secondary)}
.credential-auth-list{display:grid;gap:12px;margin-top:10px}
.credential-auth-card{padding:12px;background:var(--bg);border:1px solid var(--border);border-radius:6px}
.credential-auth-card.collapsed{padding-bottom:10px}
.credential-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.credential-card-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.credential-card-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.credential-details{display:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
.credential-details.open{display:block}
.source-policy-summary{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px}
.source-policy-details{display:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
.source-policy-details.open{display:block}
.credential-auth-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-top:8px}
.credential-auth-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.credential-pill{font-family:var(--mono);font-size:0.65rem;padding:2px 6px;border-radius:8px;background:rgba(80,250,123,0.12);color:var(--green)}
.credential-pill-warning{background:rgba(255,184,77,0.14);color:var(--yellow)}
.credential-help-warning{color:var(--yellow);margin-top:8px}

/* Search source tables */
.sq-table-wrap{max-height:420px;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;border:1px solid var(--border);border-radius:6px;background:var(--surface)}
.sq-table-wrap.is-pinned{max-height:260px;margin-bottom:12px}
.sq-table{width:100%;border-collapse:separate;border-spacing:0;font-size:0.8rem}
.sq-table th{position:sticky;top:0;z-index:2;background:var(--surface-2);color:var(--text-secondary);text-align:left;font-weight:600;padding:7px 8px;border-bottom:1px solid var(--border);box-shadow:inset 0 -1px 0 var(--border)}
.sq-table td{padding:4px}
.sq-table tbody tr:last-child td{border-bottom:0}

/* Risk badges */
.risk-badge{
  font-family:var(--mono);
  font-size:0.7rem;
  padding:1px 6px;
  border-radius:8px;
}
.risk-badge.safe{background:rgba(80,250,123,0.15);color:var(--green)}
.risk-badge.low{background:rgba(80,250,123,0.1);color:var(--green)}
.risk-badge.high{background:rgba(255,85,85,0.15);color:var(--red)}
.risk-badge.unaudited{background:rgba(241,250,140,0.15);color:var(--yellow)}

/* Import textarea */
.import-textarea{
  width:100%;
  min-height:100px;
  font-family:var(--mono);
  font-size:0.75rem;
  padding:10px;
  background:var(--bg);
  border:1px solid var(--border);
  border-radius:4px;
  color:var(--text-bright);
  resize:vertical;
  margin-bottom:8px;
}

/* Batch textarea */
.batch-textarea{
  width:100%;
  margin-top:8px;
  min-height:120px;
  font-family:var(--mono);
  font-size:0.75rem;
  padding:10px;
  background:var(--bg);
  border:1px solid var(--border);
  border-radius:4px;
  color:var(--text-bright);
  resize:vertical;
}

/* Source health dot in list items */
.source-health-dot{
  width:8px;height:8px;
  border-radius:50%;
  flex-shrink:0;
  position:relative;
  cursor:default;
}

.source-health-dot.ok{
  background:var(--green);
  box-shadow:0 0 4px var(--green-glow);
}

.source-health-dot.warn{
  background:var(--amber);
  box-shadow:0 0 4px var(--amber-dim);
}

.source-health-dot.error{
  background:var(--red);
  box-shadow:0 0 4px var(--red-dim);
}

.source-health-dot.unknown{
  background:var(--text-dim);
}

.source-health-dot.disabled{
  background:#666;
  box-shadow:none;
}

.source-health-dot::after{
  content:attr(data-tooltip);
  position:absolute;
  left:50%;
  bottom:calc(100% + 8px);
  transform:translateX(-50%);
  padding:6px 10px;
  background:var(--surface-2);
  border:1px solid var(--border);
  border-radius:4px;
  font-family:var(--mono);
  font-size:0.6rem;
  color:var(--text);
  white-space:nowrap;
  pointer-events:none;
  opacity:0;
  transition:opacity 0.2s;
  z-index:10;
}

.source-health-dot:hover::after{
  opacity:1;
}

.live-log-box{
  height:260px;
  overflow:auto;
  padding:10px;
  background:var(--bg);
  border:1px solid var(--border);
  border-radius:4px;
  font-family:var(--mono);
  font-size:0.72rem;
  line-height:1.5;
  color:var(--text);
  white-space:pre-wrap;
}

@media(max-width:560px){
  .nt-grid{grid-template-columns:1fr}
  .tabs{overflow-x:auto;flex-wrap:nowrap}
  .tab{padding:12px 14px;font-size:0.65rem}
}
</style>
<script>(function(){var t=localStorage.getItem('theme')||'light';document.documentElement.setAttribute('data-theme',t)})()</script>
</head>
<body style="opacity:0">

<!-- Login -->
<div class="login-overlay" id="loginOverlay">
  <div class="login-box">
    <h2 data-i18n="loginTitle">管理登录</h2>
    <p data-i18n="loginSubtitle">TVBox 源聚合器管理</p>
    <div class="error-msg" id="loginError" data-i18n="invalidToken">管理令牌无效</div>
    <input type="password" id="loginInput" placeholder="请输入管理令牌" data-i18n-placeholder="enterToken" autocomplete="off">
    <button class="btn" style="width:100%" onclick="auth.doLogin()" data-i18n="login">登录</button>
  </div>
</div>

<!-- Main content -->
<div class="container" id="mainContent" style="display:none">
  <header class="header">
    <div class="header-top">
      <div class="header-label" data-i18n="headerLabel">管理控制台</div>
      <div style="display:flex;gap:8px;align-items:center">
        <span id="themeDropdown"></span>
        <button class="lang-toggle" id="langToggle" onclick="doToggleLang()">中文</button>
      </div>
    </div>
    <h1 class="header-title">源<span>管理</span></h1>
    <nav class="header-nav">
      <a href="/admin/config-editor" data-i18n="navConfigEditor">配置编辑</a>
      <a href="/builder" data-i18n="navBuilder">配置构建</a>
      <a href="/status" data-i18n="navDashboard">运行状态</a>
    </nav>
    <!-- Aggregation status bar -->
    <div class="agg-bar">
      <span class="status-text" id="aggStatus" data-i18n="loadingStatus">加载中...</span>
      <button class="btn btn-sm" id="refreshBtn" onclick="triggerRefresh()" data-i18n="aggregateNow">立即聚合</button>
    </div>
  </header>

  <!-- Tabs -->
  <div class="tabs">
    <div class="tab active" data-tab="sources" onclick="switchTab('sources')"><span data-i18n="tabSources">点播源</span> <span class="badge" id="badgeSources">0</span></div>
    <div class="tab" data-tab="maccms" onclick="switchTab('maccms')"><span data-i18n="tabMacCMS">MacCMS</span> <span class="badge" id="badgeMacCMS">0</span></div>
    <div class="tab" data-tab="live" onclick="switchTab('live')"><span data-i18n="tabLive">直播源</span> <span class="badge" id="badgeLive">0</span></div>
    <div class="tab" data-tab="searchQuota" onclick="switchTab('searchQuota')" id="tabSearchQuota"><span data-i18n="tabSearchQuota">分级表</span> <span class="badge" id="badgeSearchQuota">0</span></div>
    <div class="tab" data-tab="sourceDistribution" onclick="switchTab('sourceDistribution')"><span data-i18n="tabSourceDistribution">源分发</span></div>
    <div class="tab" data-tab="settings" onclick="switchTab('settings')"><span data-i18n="tabSettings">设置</span></div>
    <div class="tab" data-tab="aggLogs" onclick="switchTab('aggLogs')"><span data-i18n="tabAggLogs">日志</span></div>
  </div>

  <!-- Sources Tab -->
  <div class="tab-panel active" id="panelSources">
    <!-- Add source -->
    <div class="section">
      <div class="section-title" id="sourceFormTitle" data-i18n="addSource">Add Source</div>
      <div class="add-form">
        <input class="name-input" type="text" id="addName" placeholder="Name (optional)" data-i18n-placeholder="nameOptional">
        <input type="url" id="addUrl" placeholder="TVBox config JSON URL" data-i18n-placeholder="configJsonUrl">
        <input class="name-input" type="text" id="addConfigKey" placeholder="Config Key (optional, for AES ECB)">
        <div style="display:flex;gap:8px" id="sourceFormButtons">
          <button class="btn" id="addBtn" onclick="addSource()" data-i18n="add">Add</button>
        </div>
      </div>
      <!-- Batch import / backup restore (collapsible) -->
      <div class="collapsible-toggle" onclick="toggleCollapsible(this)" data-i18n="importConfig">Batch Import</div>
      <div class="collapsible-body">
        <textarea id="importInput" class="import-textarea" placeholder="每行一个源：源名 URL / URL 源名 / 仅 URL；也可粘贴旧版 JSON 或远程配置 URL。" data-i18n-placeholder="importPlaceholder"></textarea>
        <div class="source-help" data-i18n="sourceListHelp">每行一个源，支持“源名 URL”“URL 源名”或仅 URL；单行 URL 仍按远程配置抓取。导入默认合并，重复 URL 不会覆盖现有源。</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-sm" id="importBtn" onclick="importConfig()" data-i18n="import">Import</button>
        </div>
        <div class="source-help" data-i18n="backupHelp">Download Backup saves all movie sources. Restore replaces the current list, so download a backup first.</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border)">
          <button class="btn btn-sm" id="exportBtn" onclick="exportConfig()" data-i18n="export">Download Backup</button>
          <input type="file" id="restoreFile" accept=".json,application/json" style="display:none" onchange="loadRestoreFile(this)">
          <button class="btn btn-sm secondary" type="button" onclick="document.getElementById('restoreFile').click()" data-i18n="chooseBackup">Choose backup file</button>
          <button class="btn btn-sm secondary" id="restoreBtn" onclick="restoreSources()" data-i18n="restoreBackup">Restore Backup</button>
          <span class="status-text" id="restoreFileName" style="font-family:var(--mono);font-size:0.75rem"></span>
          <span class="status-text" id="importResult" style="font-family:var(--mono);font-size:0.75rem"></span>
        </div>
      </div>

    <!-- Source list -->
    <div class="section">
      <div class="section-title">
        <span data-i18n="sourcesList">Sources</span>
        <span class="count" id="sourceCount">0</span>
      </div>
      <div class="source-list" id="sourceList">
      <div class="empty">正在加载源...</div>
      </div>
    </div>
    </div>
  </div>

  <!-- MacCMS Tab -->
  <div class="tab-panel" id="panelMaccms">
    <!-- Add MacCMS -->
    <div class="section">
      <div class="section-title" id="mcFormTitle" data-i18n="addMacCMS">Add MacCMS Source</div>
      <div class="add-form">
        <input class="name-input" type="text" id="mcKey" placeholder="Key (e.g. hongniuzy)" data-i18n-placeholder="mcKeyPh">
        <input class="name-input" type="text" id="mcName" placeholder="Name" data-i18n-placeholder="mcNamePh">
        <input type="url" id="mcApi" placeholder="MacCMS API URL" data-i18n-placeholder="mcApiPh">
        <div style="display:flex;gap:8px" id="mcFormButtons">
          <button class="btn" id="mcAddBtn" onclick="addMacCMS()" data-i18n="add">Add</button>
        </div>
      </div>
      <!-- Batch import (collapsible) -->
      <div class="collapsible-toggle" onclick="toggleCollapsible(this)" data-i18n="batchImport">Batch Import</div>
      <div class="collapsible-body">
        <textarea id="mcBatchInput" class="batch-textarea" placeholder="每行一个 MacCMS 源：源名 API URL / API URL 源名 / 仅 URL；也可粘贴旧版 JSON 数组。" data-i18n-placeholder="mcBatchPlaceholder"></textarea>
        <div class="source-help" data-i18n="mcListHelp">每行一个 MacCMS 源，支持“源名 API URL”“API URL 源名”或仅 URL；缺少 key 时会自动生成唯一 key。导入默认合并，重复 key/API 不会覆盖现有源。</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
          <button class="btn btn-sm" id="mcBatchBtn" onclick="batchImportMacCMS()" data-i18n="submitBatch">Import / Restore</button>
          <button class="btn btn-sm" id="mcExportBtn" onclick="exportMacCMS()" data-i18n="export">Export</button>
          <span class="status-text" id="mcBatchResult" style="font-family:var(--mono);font-size:0.75rem"></span>
        </div>
      </div>
    </div>

    <!-- MacCMS list -->
    <div class="section">
      <div class="section-title">
        <span data-i18n="macCMSSources">MacCMS Sources</span>
        <span class="count" id="mcCount">0</span>
      </div>
      <div class="source-list" id="mcList">
        <div class="empty">正在加载 MacCMS 源...</div>
      </div>
    </div>
  </div>

  <!-- Live Tab -->
  <div class="tab-panel" id="panelLive">
    <!-- Add live source -->
    <div class="section">
      <div class="section-title" id="liveFormTitle" data-i18n="addLiveSource">Add Live Source</div>
      <div class="add-form">
        <input class="name-input" type="text" id="liveName" placeholder="Name (e.g. iptv365)" data-i18n-placeholder="liveNamePh">
        <input type="url" id="liveUrl" placeholder="m3u/txt URL" data-i18n-placeholder="liveUrlPh">
        <div style="display:flex;gap:8px" id="liveFormButtons">
          <button class="btn" id="liveAddBtn" onclick="addLive()" data-i18n="add">Add</button>
        </div>
      </div>
      <!-- Live import/export (collapsible) -->
      <div class="collapsible-toggle" onclick="toggleCollapsible(this)" data-i18n="liveImportExport">Live Import / Export</div>
      <div class="collapsible-body">
        <textarea id="liveImportInput" class="import-textarea" placeholder="每行一个直播源：源名 URL / URL 源名 / 仅 URL；也可粘贴旧版 JSON、TVBox 配置或远程配置 URL。" data-i18n-placeholder="liveImportPlaceholder"></textarea>
        <div class="source-help" data-i18n="liveListHelp">每行一个直播源，支持“源名 URL”“URL 源名”或仅 URL；仍兼容旧版 JSON、TVBox 配置和远程 URL。导入默认合并，重复 URL 不会覆盖现有源。</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-sm" id="liveImportBtn" onclick="importLives()" data-i18n="liveImport">Import Live Sources</button>
          <button class="btn btn-sm" id="liveExportBtn" onclick="exportLives()" data-i18n="liveExport">Export Live Sources</button>
          <span class="status-text" id="liveImportResult" style="font-family:var(--mono);font-size:0.75rem"></span>
        </div>
      </div>
    </div>

    <!-- Live list -->
    <div class="section">
      <div class="section-title">
        <span data-i18n="liveSources">Live Sources</span>
        <span class="count" id="liveCount">0</span>
      </div>
      <div class="source-list" id="liveList">
        <div class="empty">正在加载直播源...</div>
      </div>
    </div>

    <!-- Channel Probe (Node/Docker only) -->
    <div class="section" id="channelProbeSection">
      <div class="section-title" data-i18n="channelProbeTitle">Channel Speed Probe (Node/Docker)</div>
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" id="channelProbeCheck" onchange="toggleChannelProbe()">
          <span data-i18n="channelProbeEnable">启用全量频道评估</span>
        </label>
        <label class="form-label" style="margin:0" data-i18n="channelProbeRepeatDaysLabel">重复间隔</label>
        <span data-i18n="channelProbeEvery">每</span>
        <input type="number" id="channelProbeRepeatDaysInput" class="nt-input" style="width:72px" min="1" max="30" value="1">
        <span data-i18n="channelProbeDays">天</span>
        <label class="form-label" style="margin:0" data-i18n="channelProbeTimesLabel">执行时间</label>
        <input type="text" id="channelProbeTimesInput" class="nt-input" style="width:220px" value="05:00" data-i18n-placeholder="channelProbeTimesPlaceholder" placeholder="例如 05:00, 17:00">
        <button class="btn btn-sm" id="channelProbeScheduleSaveBtn" onclick="saveChannelProbeSchedule()" data-i18n="channelProbeSaveSchedule">保存评估计划</button>
        <button class="btn btn-sm" id="channelProbeTriggerBtn" onclick="triggerChannelProbe()" data-i18n="channelProbeTrigger">立即增量补检</button>
        <button class="btn btn-sm" onclick="loadChannelProbe()" data-i18n="channelProbeRefresh">刷新测速状态</button>
      </div>
      <div class="source-help" data-i18n="channelProbeScheduleHint">重复间隔为 1 即每天；执行时间可填写多个 HH:MM。若到点时正在聚合，会排队到聚合结束后执行。启动恢复和聚合完成只补跑已经到期的计划，不重复执行。手动按钮只补检到期线路；修改每频道线路数量只重新切片已发布榜单，不触发测速。</div>
      <div id="channelProbeStatus" style="font-size:0.85rem;color:var(--text-secondary);line-height:1.6"></div>
    </div>

    <!-- Live Output Strategy -->
    <div class="section">
      <div class="section-title" data-i18n="liveUnifiedTitle">直播源质量池与下发</div>
      <div class="credential-help" data-i18n="liveUnifiedHint">候选池汇总聚合后的全部直播入口；质量池仅排除明确失效、超时或屏蔽的源，待客户端验证的 JAR/需登录源不会被轻易淘汰。下发池按统一质量排名，或按分类各自排名选择，确保只下发对应范围中更优质的源。</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="liveDisabledCheck" onchange="saveLiveDisabled()">
          <span data-i18n="liveToggleLabel">Disable live aggregation (skip live merge, output empty lives)</span>
        </label>
        <span class="status-text" id="liveDisabledStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <div id="liveStrategyOptions" style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex-wrap:wrap">
          <input type="checkbox" id="ignoreAggregatedLivesCheck" onchange="saveIgnoreAggregatedLives()">
          <span data-i18n="ignoreAggregatedLivesLabel">Ignore live sources inside subscription configs (only use manually added live sources)</span>
          <span class="status-text" id="ignoreAggregatedLivesStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
        </label>
        <fieldset style="border:0;padding:0;margin:0">
          <legend class="form-label" style="margin-bottom:6px;padding:0" data-i18n="liveMergeModeTitle">直播输出模式（二选一）</legend>
          <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">
            <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;max-width:320px">
              <input type="radio" id="liveMergeSeparated" name="liveMergeMode" value="separated" onchange="setLiveMergeMode('separated')">
              <span>
                <strong data-i18n="liveMergeSeparated">分离模式：按源分组</strong>
                <span style="display:block;font-size:0.75rem;color:var(--text-secondary)" data-i18n="liveMergeSeparatedDesc">每个直播源独立下发与展示，适合按源排查和切换。</span>
              </span>
            </label>
            <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;max-width:320px">
              <input type="radio" id="liveMergeMerged" name="liveMergeMode" value="merged" onchange="setLiveMergeMode('merged')">
              <span>
                <strong data-i18n="liveMergeMerged">合并模式：同名频道去重合并</strong>
                <span style="display:block;font-size:0.75rem;color:var(--text-secondary)" data-i18n="liveMergeMergedDesc">所有源按频道名合并，客户端只加载一个聚合直播入口。</span>
              </span>
            </label>
            <span class="status-text" id="liveMergeModeStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
          </div>
          <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:6px" data-i18n="liveMergeModeDesc">两种模式严格互斥：只会下发当前选中的一种入口，不会同时生成分离入口和合并入口。</div>
        </fieldset>
      </div>
      <div id="liveStrategyHint" style="margin-top:8px;font-size:0.8rem;color:var(--text-secondary)"></div>
    </div>
    <!-- Live Distribution (source-level quality pool -> delivery) -->
    <div class="section" id="liveDistributionSection">
      <div class="source-policy-summary">
        <span class="credential-pill" id="liveDistCounts">候选：- / 质量池：- / 下发：-</span>
        <input id="liveDistFilter" class="nt-input" style="width:200px" placeholder="搜索源名称或地址..." data-i18n-placeholder="liveDistFilterPh" oninput="renderLiveDistribution()">
        <select id="liveDistCategoryFilter" class="nt-input" style="width:150px" onchange="renderLiveDistribution()">
          <option value="all" data-i18n="liveDistCatAll">全部分类</option>
          <option value="cctv" data-i18n-text="liveCatCctv">央视</option>
          <option value="satellite" data-i18n-text="liveCatSatellite">卫视</option>
          <option value="local" data-i18n-text="liveCatLocal">地方</option>
          <option value="variety" data-i18n-text="liveCatVariety">轮播/娱乐</option>
          <option value="special" data-i18n-text="liveCatSpecial">4K/特色</option>
          <option value="ipv6" data-i18n-text="liveCatIpv6">IPv6</option>
          <option value="other" data-i18n-text="liveCatOther">其他</option>
        </select>
        <select id="liveDistSelectedFilter" class="nt-input" style="width:150px" onchange="renderLiveDistribution()">
          <option value="all" data-i18n="liveDistSelectedAll">全部状态</option>
          <option value="selected" data-i18n="liveDistSelectedOnly">仅已下发</option>
          <option value="excluded" data-i18n="liveDistSelectedExcluded">仅未下发</option>
          <option value="invalid" data-i18n="liveDistSelectedInvalid">仅明确失效</option>
          <option value="pinned" data-i18n="liveDistSelectedPinned">仅置顶</option>
        </select>
        <span id="liveDistFilterCount" style="font-size:0.75rem;color:var(--text-secondary)"></span>
      </div>

      <div class="source-policy-summary">
        <label class="form-label" style="margin:0" data-i18n="liveDistMode">下发方式</label>
        <select id="liveDistMode" class="nt-input" style="width:230px" onchange="toggleLiveDistMode()">
          <option value="simple" data-i18n-text="liveDistModeSimple">简单方式：按质量池总排名</option>
          <option value="category" data-i18n-text="liveDistModeCategory">精细方式：按分类分别选择</option>
        </select>
        <span id="liveDistSimpleWrap" style="display:contents">
          <label class="form-label" style="margin:0" data-i18n="liveDistCountLabel">下发数量</label>
          <select id="liveDistCountMode" class="nt-input" style="width:130px" onchange="toggleLiveDistCount()">
            <option value="all" data-i18n-text="liveDistCountAll">全部（-1）</option>
            <option value="none" data-i18n-text="liveDistCountNone">不下发（0）</option>
            <option value="custom" data-i18n-text="liveDistCountCustom">自定义数量</option>
          </select>
          <input type="number" id="liveDistCountInput" class="nt-input" style="width:100px;display:none" min="1" placeholder="数量" data-i18n-placeholder="liveDistCountPh" oninput="syncLiveDistCountInput()">
        </span>
        <span id="liveDistChannelUrlControls" style="display:contents">
          <label class="form-label" style="margin:0" data-i18n="liveDistChannelUrlLabel">每频道线路数</label>
          <select id="liveDistChannelUrlMode" class="nt-input" style="width:150px" onchange="toggleLiveDistChannelUrlCount()">
            <option value="all" data-i18n-text="liveDistChannelUrlAll">全部</option>
            <option value="custom" data-i18n-text="liveDistChannelUrlCustom">自定义数量</option>
          </select>
          <input type="number" id="liveDistChannelUrlCount" class="nt-input" style="width:100px;display:none" min="1" placeholder="线路数" data-i18n-placeholder="liveDistChannelUrlPh">
        </span>
        <button class="btn btn-sm" onclick="saveLiveDistributionPolicy()" data-i18n="save">保存</button>
        <span class="status-text" id="liveDistStatus" style="font-size:0.8rem"></span>
      </div>
      <div id="liveDistSimpleHint" style="font-size:0.78rem;color:var(--text-secondary);margin-top:4px" data-i18n="liveDistSimpleHint">选择“全部”即质量池全部下发，不做任何隐式截断；应用端会一次性获得所有可用直播源。</div>
      <div id="liveDistChannelUrlHint" style="font-size:0.78rem;color:var(--text-secondary);margin-top:4px" data-i18n="liveDistChannelUrlHint">合并模式按频道内质量排序后限制线路数；默认每频道保留优选的前 15 条线路，选择全部则保留所有优选线路。</div>

      <div id="liveDistCategoryWrap" style="display:none;margin-top:10px">
        <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:6px" data-i18n="liveDistCategoryHint">为每个分类分别设置下发数量；每个分类只在该分类自己的质量排名内取靠前的源。留空或选“全部”表示该分类不限制；“不下发”表示该分类不选择。</div>
        <div id="liveDistBuckets" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px"></div>
        <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" onclick="applyLiveDistRecommended()" data-i18n="liveDistRecommended">填入推荐值</button>
          <button class="btn btn-sm" onclick="setAllLiveDistBuckets('all')" data-i18n="liveDistBucketAllSel">分类全选</button>
          <button class="btn btn-sm" onclick="setAllLiveDistBuckets('none')" data-i18n="liveDistBucketNoneSel">分类全不选</button>
        </div>
      </div>


      <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:10px">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:6px">
          <span style="font-weight:600" data-i18n="livePoolTitle">直播源质量池</span>
          <span style="font-size:0.78rem;color:var(--text-secondary)" data-i18n="livePoolHint">按质量分从高到低排列；健康与历史成功优先。屏蔽或置顶仅影响本表与下发选择。</span>
          <button class="btn btn-sm" onclick="loadLiveDistribution()" data-i18n="refresh">刷新</button>
        </div>
        <div id="liveDistTable" style="overflow-x:auto">
          <div style="color:var(--text-secondary);font-size:0.85rem" data-i18n="liveDistNoData">暂无直播源数据，请先执行一次聚合。</div>
        </div>
      </div>

      <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:10px">
        <div style="font-weight:600;margin-bottom:6px" data-i18n="liveMergeReportTitle">合并报告</div>
        <div id="liveMergeReport" style="font-size:0.82rem;color:var(--text-secondary);line-height:1.7" data-i18n="liveMergeReportEmpty">暂无合并报告。</div>
      </div>
    </div>
  </div>

  <!-- Search Quota Tab -->
  <div class="tab-panel" id="panelSearchQuota">
    <div class="section">
      <div class="section-title" data-i18n="sqSelected">质量池</div>
      <div id="sqSelectedInfo" style="margin-bottom:8px;font-size:0.8rem;color:var(--text-secondary)"></div>
      <div style="margin-bottom:8px;font-size:0.8rem;color:var(--text-secondary)" data-i18n="sqRankingHint">所有列表按质量池总排名排列；每个分类表同时显示该分类内排名。置顶源按实际选择置顶的时间排序；分类置顶只在本分类内优先，不突破分类下发优先级。</div>
      <div id="sqQualityGrades" style="margin-bottom:8px;font-size:0.8rem;color:var(--text-secondary)"></div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
        <input id="sqSourceFilter" class="nt-input" style="width:220px" placeholder="搜索源名称或源标识..." data-i18n-placeholder="sqSourceFilterPh" oninput="renderSearchSources()">
        <select id="sqGradeFilter" class="nt-input" style="width:190px" onchange="renderSearchSources()">
          <option value="all" data-i18n="sqFilterAll">全部等级</option>
          <option value="pinned" data-i18n="sqFilterPinned">仅置顶源</option>
          <option value="excellent" data-i18n="sqExcellent">优</option>
          <option value="good" data-i18n="sqGood">良</option>
          <option value="usable" data-i18n="sqUsable">可用</option>
          <option value="untestable" data-i18n="sqUntestable">待客户端最终验证</option>
          <option value="transient" data-i18n="sqTransient">临时失败</option>
          <option value="timeout" data-i18n="sqTimeout">超时</option>
          <option value="blocked" data-i18n="sqBlocked">已屏蔽</option>
        </select>
        <span id="sqSourceFilterCount" style="font-size:0.75rem;color:var(--text-secondary)"></span>
      </div>
      <div id="sqSelectedTable">
        <div style="color:var(--text-secondary);font-size:0.85rem" data-i18n="sqNoData">Run aggregation to see results</div>
      </div>
    </div>
  </div>

  <!-- Source Distribution Tab -->
  <div class="tab-panel" id="panelSourceDistribution">
    <div class="section">
      <div class="section-title" data-i18n="credentialDistributionTitle">客户端鉴权与源分发</div>
      <div class="credential-help" data-i18n="credentialDistributionDesc">鉴权码只控制下发哪些源，不再保存或注入任何网盘凭证。关闭强制鉴权时，根链接正常下发源；启用后根链接不下发源，必须使用 /auth/&lt;鉴权码&gt;/ 访问。</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="credentialRequireAuth" onchange="renderCredentialDistribution()">
          <span data-i18n="credentialRequireAuth">强制客户端鉴权</span>
        </label>
        <button class="btn btn-sm" onclick="addCredentialAuthCode()" data-i18n="credentialAddCode">添加鉴权码</button>
        <button class="btn btn-sm" onclick="saveCredentialDistribution()" data-i18n="save">保存</button>
        <span class="credential-status" id="credentialDistributionStatus"></span>
      </div>

      <!-- Root link card -->
      <div class="credential-auth-card credential-card" id="rootLinkCard" data-auth-id="__root__" style="margin-top:12px">
        <div class="credential-card-head">
          <div class="credential-card-title">
            <strong style="color:var(--text-bright)" data-i18n="rootLinkTitle">根链接</strong>
            <span class="credential-pill" id="rootSourceSelectionSummary">全部 / 不限</span>
          </div>
          <div class="credential-card-actions">
            <button class="btn btn-sm" id="rootSourceSelectionToggle" onclick="toggleRootSourcePolicyDetails()" aria-expanded="false" data-i18n="showSourceSettings">设置源选择</button>
            <button class="btn btn-sm" onclick="copyClientLink(window.location.origin + '/')" data-i18n="credentialCopyRoot">复制点播链接</button>
            <button class="btn btn-sm" onclick="copyClientLink(window.location.origin + '/live')" data-i18n="credentialCopyLive">复制直播链接</button>
            <button class="btn btn-sm" onclick="saveSearchQuota('root')" data-i18n="save">保存</button>
            <span class="status-text" id="rootSourceSelectionStatus" style="font-size:0.8rem"></span>
          </div>
        </div>
        <div class="source-policy-details" id="rootSourceSelectionDetails">
          <div class="credential-help" data-i18n="rootSourceSelectionHint">简单方式按统一质量排序从前向后取源；精细方式按质量等级和源类型分别取各自排序靠前的源。两种方式互斥。</div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px">
            <label class="form-label" style="margin:0" data-i18n="sourceSelectionMode">选择方式</label>
            <select id="rootSourceSelectionModeInput" class="nt-input" style="width:250px" onchange="toggleRootSourceSelection()">
              <option value="simple" data-i18n-text="sourceSelectionSimple">简单选择：按质量池总排序</option>
              <option value="category" data-i18n-text="sourceSelectionCategory">精细选择：按分类分别选择</option>
            </select>
            <label class="form-label" style="margin:0" data-i18n="rootSourceCount">下发源数量</label>
            <select id="rootSourceCountModeInput" class="nt-input" style="width:130px" onchange="toggleRootSourceCount()">
              <option value="all" data-i18n-text="credentialBucketAll">全部</option>
              <option value="none" data-i18n-text="credentialBucketNone">不下发</option>
              <option value="custom" data-i18n-text="credentialBucketCustom">自定义数量</option>
            </select>
            <input type="number" id="rootSourceCountInput" class="nt-input" style="width:90px" min="1" placeholder="数量" data-i18n-placeholder="sourceCountPlaceholder" oninput="syncRootSourceCountInput()">
          </div>
          <div id="rootSourceBuckets" style="display:none;margin-top:8px"></div>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:10px">
            <input type="checkbox" id="rootAttachLivesCheck" onchange="saveRootAttachLives()">
            <span data-i18n="liveAttachPerAuth">点播链接附带直播源</span>
            <span class="status-text" id="rootAttachLivesStatus" style="font-size:0.8rem"></span>
          </label>
          <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:4px" data-i18n="liveAttachLinkHint">附带后应用端只需配置点播链接即可解析直播源；不附带时点播链接不含直播，可单独配置直播链接 /live。</div>
          <div style="margin-top:6px;font-size:0.8rem;color:var(--text-secondary)" data-i18n="qualityGradeDesc">质量分级（后台分块测速，不影响应用端启动速度）：优 ≤1000ms、良 1001-3000ms、可用 3001-6000ms。服务端只验证可直接请求的源；可搜索 JAR/客户端运行时源无法由服务端直接确认，但仍参与客户端搜索；默认全部按质量排序下发，只有超时和屏蔽源排除。</div>
        </div>
      </div>

      <div id="credentialDistributionList" class="credential-auth-list" style="margin-top:12px"></div>
    </div>
  </div>

  <!-- Settings Tab -->
  <div class="tab-panel" id="panelSettings">
    <div class="section">
      <div class="section-title" data-i18n="updateScheduleTitle">更新与质量计划</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label class="form-label" style="margin:0" data-i18n="aggregationInterval">聚合更新频率</label>
        <input type="number" id="cronSelect" class="nt-input" style="width:110px" min="1" max="8760" step="1" value="24" oninput="toggleCronTimeVisibility()">
        <span data-i18n="intervalHoursUnit">小时</span>
        <label class="form-label" style="margin:0" data-i18n="cronTimeLabel">每日执行时刻</label>
        <input type="time" id="cronTimeInput" class="nt-input" style="width:120px" value="05:00">
        <label style="display:flex;gap:6px;align-items:center;font-size:0.85rem;cursor:pointer">
          <input type="checkbox" id="qualityFollowAggregationInput" checked>
          <span data-i18n="qualityFollowAggregation">聚合完成后重测质量池</span>
        </label>
        <label class="form-label" style="margin:0" data-i18n="qualityFullRepeatDays">全量分级周期（天）</label>
        <input type="number" id="qualityFullRepeatDaysInput" class="nt-input" style="width:80px" min="1" max="365" value="7">
        <span id="qualityTimezoneLabel" style="font-size:0.8rem;color:var(--text-secondary)">时区：北京时间（UTC+8）</span>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-sm" id="cronSaveBtn" onclick="saveUpdateSchedule()" data-i18n="save">保存</button>
        <button class="btn btn-sm" id="qualityRunCandidateBtn" onclick="runQualityNow('candidate')" data-i18n="qualityRunPool">重测质量池</button>
        <button class="btn btn-sm" id="qualityRunFullBtn" onclick="runQualityNow('full')" data-i18n="qualityRunFull">全量重测</button>
        <button class="btn btn-sm" onclick="refreshQualityReport()" data-i18n="qualityRefresh">刷新分级状态</button>
        <span class="status-text" id="cronStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <div style="margin-top:8px;font-size:0.8rem;color:var(--text-secondary)" data-i18n="updateScheduleDesc">主聚合按选定频率执行；质量池重测跟随主聚合，避免同一时段重复探测和重复写 KV。全量分级是低频维护任务，用于回收长时间未参与聚合的源。</div>
      <div id="qualityDynamicStats" style="margin-top:10px;font-size:0.82rem;color:var(--text-secondary);line-height:1.7"></div>
    </div>

    <div class="section">
      <div class="section-title" data-i18n="speedTestToggle">影视站点测速</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="speedTestCheck" onchange="saveSpeedTest()" checked>
        <span data-i18n="speedTestLabel">聚合时测速并剔除不可达的影视站点</span>
        </label>
        <span class="status-text" id="speedTestStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <div style="margin-top:6px;font-size:0.8rem;color:var(--text-secondary)" data-i18n="speedTestDesc">When disabled, all sites are kept without testing reachability</div>
    </div>

    <div class="section">
      <div class="section-title" data-i18n="edgeProxies">边缘函数代理</div>
      <div style="margin-bottom:6px;font-size:0.8rem;color:var(--text-secondary)" data-i18n="edgeProxiesDesc">Configure edge function URLs for proxy fallback (fetch retry + image CDN). Local Docker mode only.</div>
      <div class="nt-grid">
        <div>
          <label class="form-label">Cloudflare Worker 地址</label>
          <input type="text" id="edgeCfUrl" class="nt-input" placeholder="https://tvbox.example.com">
        </div>
        <div>
          <label class="form-label">Vercel 代理地址</label>
          <input type="text" id="edgeVercelUrl" class="nt-input" placeholder="https://fetch.example.com">
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
        <button class="btn btn-sm" onclick="saveEdgeProxies()" data-i18n="save">Save</button>
        <span class="status-text" id="edgeProxiesStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
    </div>

    <div class="section">
      <div class="section-title" data-i18n="searchQuota">应用端解析器配额</div>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <label class="form-label" style="margin:0" data-i18n="maxParses">解析器上限</label>
        <input type="number" id="maxParsesInput" class="nt-input" style="width:90px" min="0" max="1000" value="0">
        <button class="btn btn-sm" id="searchQuotaSaveBtn" onclick="saveSearchQuota()" data-i18n="save">保存</button>
        <button class="btn btn-sm" onclick="applyRecommendedQuota()" data-i18n="qualityUseRecommended">填入推荐值</button>
        <span class="status-text" id="searchQuotaStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <!-- Internal safety values: hidden from normal use and kept for backward compatibility. -->
      <input type="hidden" id="maxQuickSearchInput" value="0">
      <input type="hidden" id="maxStartupQuickSearchInput" value="0">
      <input type="hidden" id="startupSiteLimitInput" value="0">
      <input type="hidden" id="autoSearchLimitInput">
      <input type="hidden" id="sortSearchBySpeedInput">
      <input type="hidden" id="leanStartupInput">
      <input type="hidden" id="startupModeInput" value="lean">
      <input type="hidden" id="pruneDeadParsesInput">
      <div id="searchQuotaStats" style="margin-top:8px;font-size:0.8rem;color:var(--text-secondary);line-height:1.6"></div>

    </div>

    <div class="section">
      <div class="section-title" data-i18n="nameTransform">名称定制</div>
      <div class="nt-grid">
        <div>
          <label class="form-label" data-i18n="ntPrefix">前缀</label>
          <input type="text" id="ntPrefix" class="nt-input" placeholder="e.g. 【RioTV】" data-i18n-placeholder="ntPrefixPh">
        </div>
        <div>
          <label class="form-label" data-i18n="ntSuffix">后缀</label>
          <input type="text" id="ntSuffix" class="nt-input" placeholder="e.g.  · Curated" data-i18n-placeholder="ntSuffixPh">
        </div>
      </div>
      <div style="margin-bottom:10px">
        <label class="form-label" data-i18n="ntPromoReplace">推广替换文字（留空则删除）</label>
        <input type="text" id="ntPromoReplace" class="nt-input" placeholder="e.g. Premium" data-i18n-placeholder="ntPromoReplacePh">
      </div>
      <div style="margin-bottom:10px">
        <label class="form-label" data-i18n="ntExtraPatterns">额外清洗正则（每行一条）</label>
        <textarea id="ntExtraPatterns" class="nt-textarea" placeholder="e.g. sponsor[：:]\\S+" data-i18n-placeholder="ntExtraPatternsPh"></textarea>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="btn" id="ntSaveBtn" onclick="saveNameTransform()" data-i18n="save">Save</button>
        <span class="status-text" id="ntStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
    </div>

    <!-- 相似去重配置 -->
    <div class="section">
      <div class="section-title" data-i18n="dedupConfigTitle">相似名称去重</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="similarDedupCheck" onchange="saveDedupConfig()" checked>
          <span data-i18n="similarDedupLabel">启用相似名称去重（保留最快）</span>
        </label>
      </div>
      <div style="margin-top:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label class="form-label" style="margin:0" data-i18n="dedupThreshold">相似度阈值</label>
        <input type="range" id="dedupThreshold" min="50" max="100" value="85" style="width:120px" oninput="$('dedupThresholdVal').textContent=this.value+'%'">
        <span id="dedupThresholdVal" style="font-family:var(--mono);font-size:0.8rem">85%</span>
        <button class="btn btn-sm" onclick="saveDedupConfig()" data-i18n="save">Save</button>
        <span class="status-text" id="dedupStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
    </div>

    <!-- 分组排序 -->
    <div class="section">
      <div class="section-title" data-i18n="groupOrderTitle">站点分组排序</div>
      <div style="margin-bottom:10px;display:flex;gap:10px;align-items:center">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="groupOrderEnabled" onchange="saveGroupOrder()">
          <span data-i18n="groupOrderEnabled">启用分组排序</span>
        </label>
        <select id="groupOrderUnmatched" class="nt-input" style="width:auto;min-width:120px" onchange="saveGroupOrder()">
          <option value="after">未匹配项 → 后置</option>
          <option value="before">未匹配项 → 前置</option>
        </select>
        <span class="status-text" id="groupOrderStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <div id="groupOrderRules"></div>
      <button class="btn btn-sm" onclick="addGroupRule()" style="margin-top:8px" data-i18n="groupOrderAdd">+ 添加规则</button>
    </div>

    <!-- 背景设置 -->
    <div class="section">
      <div class="section-title" data-i18n="bgSettingsTitle">背景设置</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
        <select id="bgType" class="nt-input" style="width:auto;min-width:120px" onchange="onBgTypeChange()">
          <option value="default">默认</option>
          <option value="image">图片地址</option>
          <option value="solid">纯色</option>
          <option value="gradient">渐变</option>
        </select>
      </div>
      <div id="bgImageGroup" style="display:none;margin-bottom:10px">
        <input type="text" id="bgImageUrl" class="nt-input" placeholder="https://example.com/bg.jpg">
      </div>
      <div id="bgSolidGroup" style="display:none;margin-bottom:10px">
        <input type="color" id="bgSolidColor" value="#0a0e14" style="width:50px;height:30px;border:none;cursor:pointer">
      </div>
      <div id="bgGradientGroup" style="display:none;margin-bottom:10px">
        <input type="text" id="bgGradient" class="nt-input" placeholder="linear-gradient(180deg, #0a0e14, #1a2030)">
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="btn btn-sm" onclick="saveBgSettings()" data-i18n="save">Save</button>
        <span class="status-text" id="bgStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
    </div>

    <!-- 智能 Base URL -->
    <div class="section">
      <div class="section-title" data-i18n="smartBaseUrlTitle">智能基础地址</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="smartBaseUrlCheck" onchange="saveSmartBaseUrl()">
        <span data-i18n="smartBaseUrlLabel">根据客户端访问地址自动生成 JAR/图片地址（仅局域网，设置 DMZ=0 允许公网）</span>
        </label>
        <span class="status-text" id="smartBaseUrlStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
    </div>

    <!-- 站点验活 -->
    <div class="section">
      <div class="section-title" data-i18n="siteProbeTitle">站点内容验活与自动清理</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
        <label class="form-label" style="margin:0" data-i18n="probeDepthLabel">验活深度：</label>
        <select id="probeDepthSelect" class="nt-input" style="width:auto;min-width:140px" onchange="saveProbeDepth()">
          <option value="deep" data-i18n-text="probeDeep">深度（验证内容）</option>
          <option value="shallow" data-i18n-text="probeShallow">浅层（仅 HTTP）</option>
        </select>
        <span class="status-text" id="probeDepthStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" id="autoCleanCheck" onchange="saveAutoClean()">
          <span data-i18n="autoCleanLabel">连续失败 5 次自动屏蔽（每次最多 5 个）</span>
        </label>
        <span class="status-text" id="autoCleanStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
      </div>
      <div style="margin-top:6px;font-size:0.8rem;color:var(--text-dim)" data-i18n="siteProbeDesc">Deep mode checks type0/type1 content validity. Failed sites get [⚠] marker after 3 failures.</div>
    </div>
  </div>

  <!-- Agg Logs Tab -->
  <div class="tab-panel" id="panelAggLogs">
    <div class="section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:8px;flex-wrap:wrap">
        <div class="section-title" style="margin:0" data-i18n="liveLogsTitle">实时日志</div>
        <div style="display:flex;gap:8px;align-items:center">
          <span class="status-text" id="liveLogsStatus" style="font-family:var(--mono);font-size:0.75rem"></span>
          <button class="btn btn-sm" onclick="connectLiveLogs()" data-i18n="connectLogs">连接</button>
          <button class="btn btn-sm btn-danger" onclick="disconnectLiveLogs()" data-i18n="disconnectLogs">断开</button>
        </div>
      </div>
      <div id="liveLogsBox" class="live-log-box"></div>
    </div>
    <div class="section">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <div class="section-title" style="margin:0" data-i18n="aggLogsTitle">Aggregation Logs</div>
        <button class="btn btn-sm" onclick="clearAggLogs()" data-i18n="clearLogs">Clear All</button>
      </div>
      <div id="aggLogsList" style="font-size:0.85rem"></div>
    </div>
  </div>

  <div class="footer">
    <span data-i18n="footer">TVBox Source Aggregator &middot; Admin Console</span>
  </div>
</div>

<script>
${sharedUi}

// --- i18n ---
const translations = {
  en: {
    loginTitle:'Admin Access', loginSubtitle:'TVBox Aggregator Management',
    invalidToken:'Invalid token', enterToken:'Enter admin token', login:'Login',
    connectionFailed:'Connection failed', connecting:'Connecting', connected:'Connected', disconnected:'Disconnected',
    headerLabel:'Admin Console', navConfigEditor:'Config Editor', navDashboard:'Dashboard',
    tabSources:'On-demand Sources', tabMacCMS:'MacCMS', tabLive:'Live Sources', tabSettings:'Settings', tabAggLogs:'Logs', tabSourceDistribution:'Source Distribution',
    showSourceSettings:'Source settings', hideSourceSettings:'Hide source settings', rootSourcePolicySummary:'Root: {policy}', credentialConfiguredSources:'{count} auth code(s)',
    aggLogsTitle:'Aggregation Logs', clearLogs:'Clear All', liveLogsTitle:'Live Logs', connectLogs:'Connect', disconnectLogs:'Disconnect',
    dedupConfigTitle:'Similar Name Dedup', similarDedupLabel:'Enable similar-name dedup (keep fastest)', dedupThreshold:'Threshold',
    groupOrderTitle:'Site Group Order', groupOrderEnabled:'Enable group ordering', groupOrderAdd:'+ Add Rule',
    bgSettingsTitle:'Background Settings',
    addSource:'Add Source', editSource:'Edit Source', edit:'Edit', cancel:'Cancel', updating:'Updating...', sourceUpdated:'Source updated', aggregation:'Aggregation', sourcesList:'Sources',
    addMacCMS:'Add MacCMS Source', editMacCMS:'Edit MacCMS Source', macCMSSourceUpdated:'MacCMS source updated', macCMSSources:'MacCMS Sources',
    addLiveSource:'Add Live Source', editLiveSource:'Edit Live Source', liveSourceUpdated:'Live source updated', liveSources:'Live Sources',
    liveImportExport:'Live Import / Export', liveImportPlaceholder:'One live source per line: Name URL / URL Name / URL only; a single URL accepts a live source, TVBox config, or remote config.', liveListHelp:'One live source per line. Supports “Name URL”, “URL Name”, or URL only. A single URL expands when it returns a TVBox config; otherwise it is imported as a live source. Legacy JSON and remote config URLs are also supported. Import merges by default and duplicate URLs are skipped.', liveImport:'Import Live Sources', liveExport:'Export Live Sources', liveImporting:'Importing...', liveImported:'Live sources imported', liveImportDuplicates:'duplicates skipped', liveImportParseFailed:'Failed to import live sources',
    nameOptional:'Name (optional)', configJsonUrl:'TVBox config JSON URL',
    mcKeyPh:'Key (e.g. hongniuzy)', mcNamePh:'Name', mcApiPh:'MacCMS API URL',
    liveNamePh:'Name (e.g. iptv365)', liveUrlPh:'m3u/txt URL',
    add:'Add', adding:'Adding...', batchImport:'Batch Import / Restore',
    mcBatchPlaceholder:'One MacCMS source per line: Name API URL / API URL Name / URL only; legacy JSON array is also accepted.',
    mcListHelp:'One MacCMS source per line. Supports “Name API URL”, “API URL Name”, or URL only. A unique key is generated when omitted. Import merges by default and duplicate key/API entries are skipped.',
    submitBatch:'Import / Restore',refresh:'Refresh', aggregateNow:'Aggregate now', aggregateNowRunning:'Aggregating...', running:'Running...', remove:'Remove', test:'Test',
    loadingStatus:'Loading...',
    lastUpdate:'Last update: ', neverUpdated:'No successful update yet', updateFailed:'Recent aggregation failed: ',
    failedLoadStatus:'Failed to load status',
    noSources:'No sources configured. Add one above.',
    noMacCMS:'No MacCMS sources. Add one above.',
    noLives:'No live sources. Add one above.',
    failedLoad:'Failed to load sources',
    failedLoadMacCMS:'Failed to load MacCMS sources',
    failedLoadLives:'Failed to load live sources',
    sourceAdded:'Source added', sourceRemoved:'Source removed',
    networkError:'Network error', testing:'Testing...',
    valid:'Valid', invalidUnreachable:'Invalid / Unreachable',
    liveSourceAdded:'Live source added', removed:'Removed', disabledStatus:'Disabled', enable:'Enable', disable:'Disable', sourceDisabled:'Source disabled', sourceEnabled:'Source enabled',
    invalidJson:'Invalid JSON', mustBeArray:'Must be a JSON array',
    allFieldsRequired:'All fields required', importFailed:'Import failed',
    aggregationStarted:'Aggregation started', aggregationCompleted:'Aggregation completed', aggregationAlreadyRunning:'Aggregation is already running', refreshTimedOut:'Aggregation is taking too long and may be stuck; status will keep updating', refreshFailed:'Refresh failed',
    importConfig:'Batch Import', backupRestore:'Source Backup & Restore', backupHelp:'Download Backup saves all movie sources. Restore replaces the current list, so download a backup first.', import:'Import', importing:'Importing...', restoreBackup:'Restore Backup', restoring:'Restoring...', chooseBackup:'Choose backup file', restoreFileLoaded:'Loaded backup:', restoreBackupConfirm:'Replace all current sources with this backup? This cannot be undone.', restored:'Backup restored', restoreFailed:'Restore failed', restoreInvalidJson:'This is not a valid source backup JSON file.',
    importPlaceholder:'One source per line: Name URL / URL Name / URL only; legacy JSON or remote config URL is also accepted.',
    sourceListHelp:'One source per line. Supports “Name URL”, “URL Name”, or URL only. A single URL without a name is still fetched as a remote TVBox config. Import merges by default and duplicate URLs are skipped.',
    importMulti:'Multi-repo detected', importSingle:'Single config detected',
    importAdded:'added', importDuplicates:'duplicates', importInvalid:'invalid', importParseFailed:'Failed to parse',
    exportConfig:'Download Backup', export:'Download Backup', exporting:'Exporting...', exported:'Backup downloaded', exportFailed:'Export failed',
    nameTransform:'Name Transform', ntPrefix:'Prefix', ntSuffix:'Suffix',
    ntPromoReplace:'Promo Replacement (empty = delete)', ntExtraPatterns:'Extra Clean Patterns (one regex per line)',
    ntPrefixPh:'e.g. 【RioTV】', ntSuffixPh:'e.g.  · Curated',
    ntPromoReplacePh:'e.g. Premium', ntExtraPatternsPh:'e.g. sponsor[：:]\\\\S+',
    updateScheduleTitle:'Update & Quality Schedule',
    aggregationInterval:'Aggregation interval',
    cronTimeLabel:'Daily run time',
    intervalHoursUnit:'hours',
    cronTimeDailyOnly:'Only used for the once-daily interval',
    qualityFollowAggregation:'Refresh quality pool after aggregation',
    updateScheduleDesc:'The main aggregation runs at the selected interval; quality-pool rechecks follow the main aggregation to avoid duplicate probing and KV writes in the same window. Full grading is a low-frequency maintenance run that retires sources absent from recent aggregations. Render/Node executes the daily time exactly to the minute; Cloudflare checks hourly and runs at the first full hour after the configured time.',
    cronInterval:'Source Aggregation Schedule',
    speedTestToggle:'Media Site Speed Test', speedTestLabel:'Enable speed testing and remove unreachable media sites during aggregation', speedTestDesc:'This tests media-site API endpoints during aggregation. It is separate from search-quality grading and site-content probing.',
    edgeProxies:'Edge Function Proxies', edgeProxiesDesc:'Configure edge function URLs for proxy fallback (fetch retry + image CDN). Local Docker mode only.',
    storageStatus:'Storage Status', storageStatusDesc:'Shows remote persistence health. Render local SQLite is only a cache; critical settings count as saved only after the remote KV write succeeds.',
    storageMode:'Mode', storageRemoteConfigured:'Remote KV configured', storageNamespace:'Namespace (masked)', storageRemoteTimeout:'Remote timeout', storageLastRead:'Last remote read', storageLastWrite:'Last remote write', storagePendingWrites:'Pending writes', storageCoolingDown:'Remote cooling down', storageLastError:'Last remote error', storageSkippedLocalWrites:'Local-only writes skipped', storageLastSkippedKey:'Last local-only key', yes:'Yes', no:'No',
    refreshing:'Refreshing...', loading:'Loading...',
    cronEvery1h:'Every 1 hour', cronEvery3h:'Every 3 hours', cronEvery6h:'Every 6 hours',
    cronEvery12h:'Every 12 hours', cronEveryDay:'Once a day',
    save:'Save', saving:'Saving...', saved:'Saved', saveFailed:'Save failed',
    noHealthData:'No data yet', healthFails:'Fails',
    healthLastOk:'Last OK',
    qualitySchedule:'Search Quality Grading',
    qualityEnabled:'Enable scheduled grading',
    qualityTimes:'Times', qualityTimesPh:'e.g. 04:30, 16:30', qualityRepeatDays:'Quality pool refresh (days)', qualityFullRepeatDays:'Full grading interval (days)',
    qualityRunPool:'Retest quality pool', qualityRunFull:'Full re-grade', qualityRunNow:'Run now', qualityRefresh:'Refresh grading status', qualityStatusLabel:'Status', qualityStatusMode:'mode',
    qualityScheduleDesc:'Grading runs asynchronously in the background and returns immediately, so the page and other requests are never blocked. Daily runs refresh the quality pool with ordinary HTTP quality checks. Sources that require cloud-drive login, JAR execution or other client-side capabilities are finally verified by the client. Cloud-drive login and credentials are handled entirely by the client and are never stored, distributed or injected by the server. When the full-grading interval is reached or the quality pool is empty, a full grading run happens automatically. Both Cloudflare and Node/Render run in small chunks and yield between chunks; Node/Render resumes from the saved cursor after a restart.',
    qualityGradeDesc:'Quality grades run in background chunks and do not block client startup: excellent <=1000ms, good 1001-3000ms, usable 3001-6000ms. The server verifies directly reachable sources only. Searchable JAR/client-runtime sources remain eligible through the quality pool; they are not the same as unsearchable. The default is all eligible fallback sources, and each auth code can set client fallback to 0, N, or all. Recoverable failures and timeouts remain as low-priority fallbacks; only confirmed invalid sources are excluded. Source categories and counts are configured per auth code; the global parser limit is the only global runtime cap.',
    qualityNoSnapshot:'No grading result yet. Run grading once to build the quality pool.',
    qualityStateIdle:'idle', qualityStateRunning:'running', qualityStateDone:'done', qualityStateError:'error',
    qualityLastRun:'Last run', qualityNextRun:'Next run', qualityLastFullRun:'Last full run', qualityNextFullRun:'Next full run', qualityNever:'never',
    qualityGradesTitle:'Quality grades', qualityRecommended:'Recommended', qualityRecParses:'parser limit', sqCumulative:'cumulative', qualityUseRecommended:'Fill recommended value', qualityRecommendedApplied:'Recommended parser limit filled in; click Save in Parser Quota.', qualityActualCounts:'Current actual counts', sqStatsAssessed:'assessed', sqStatsUsablePool:'quality pool',
    qualityTimesHint:'Uses the timezone configured by QUALITY_TIMEZONE (default Asia/Shanghai, UTC+8). Comma-separated HH:MM, up to 12 per day. Quality pool refresh re-tests quality-pool sources every N days. Full grading re-grades all searchable sources every N days.',
    qualityRunningNote:'Grading is running in the background; you can keep using the page.',
    qualityScheduleSaved:'Schedule saved', qualityReportRefreshed:'Report refreshed',
    searchQuota:'Client Parser Quota',
    maxParses:'Parser limit', autoSearchLimit:'Auto safe limit', searchQuotaDesc:'This only controls how many healthy parsers the root config serves. 0 means unlimited. Searchable source categories and counts are controlled per auth code; the root URL is no longer trimmed by a global searchable-source limit.', sortSearchBySpeed:'Sort by speed', sortSearchBySpeedDesc:'Uses existing site speed-test results to put faster sources first; no extra network requests. Pinned sources stay first.', leanStartup:'Lean startup', leanStartupDesc:'Lean mode keeps at most 20 top ordinary searchable sources and omits unpinned remote JAR/extension (type 3) sources from the root startup config to shorten TVBox startup. Pinned sources are always kept, and local/inline plugins remain available. The full set remains available at /config-full.json.', maxStartupQuickSearchDesc:'Number of ordinary searchable sources kept in the root startup config (default 20; 0 means unlimited). Unpinned remote type 3 plugins are not proactively sent in lean startup; pinned plugins are kept. /config-full.json always keeps the full set.', startupOptimizationDesc:'The root startup config keeps 20 top quick-search sources by default and does not proactively send unpinned remote plugin sources. Searchable source categories and counts are selected per auth code; /config-full.json contains the full searchable set.', startupMode:'Startup mode', startupModeLean:'Lean', startupModeFull:'Full', startupModeDesc:'Lean serves a trimmed config at the root address for faster startup. Full is still available at /config-full.json.', pruneDeadParses:'Prune dead parsers', pruneDeadParsesDesc:'Probes parser endpoints and removes confirmed failures/timeouts so clients do not wait for each dead parser during startup.',
    tabSearchQuota:'Quality Grades',
    sqStatsCurrent:'Current actual counts', sqStatsSearchable:'searchable sources', sqStatsQuick:'quick search', sqStatsQuickLimit:'automatic limit', sqStatsPool:'quality pool', sqStatsServerVerified:'server verified', sqStatsClientFallback:'client fallback', sqStatsParsers:'Parsers', sqStatsKept:'kept', sqStatsProbed:'probed', sqStatsRemoved:'removed', sqStatsLimit:'limit', sqStatsUnlimited:'unlimited', sqStatsQuality:'Quality grades', sqStatsNoData:'Run aggregation to show quality grades and parser counts.', sqPoolTotal:'Total quality-pool sources', sqStatsDistributable:'actual distributable', sqStatsBlocked:'blacklist blocked', sqQuality:'graded',
    sqKey:'Source identifier', sqName:'Source name', sqSource:'Source type', sqReason:'Exclusion reason', sqGrade:'Quality grade / score', sqSpeedStatus:'Response speed / confidence', sqRank:'Overall / category rank', sqAction:'Action',
    sqExcellent:'Excellent', sqGood:'Good', sqUsable:'Usable', sqUntestable:'Client verification', sqTransient:'Transient failure', sqTimeout:'Timeout', sqUnusable:'Unusable',
    sqRankingHint:'Lists follow the overall quality-pool rank; each category table also shows its category rank. Pins are ordered by when they were selected. Global pins may cross categories; category pins only lead within their own category and never break category delivery priority.', sqPin:'Pin', sqUnpin:'Unpin', sqPinGlobal:'Pin globally', sqPinCategory:'Pin in category', sqPinnedGlobal:'Global pin', sqPinnedCategory:'Category pin',
    sqBlock:'Block', sqUnblock:'Unblock', sqBlocked:'Blocked', sqBlockedDesc:'Blocked sources are excluded from all client outputs but remain here so they can be restored.', sqSourceFilterPh:'Search source name or key...', sqFilterAll:'All grades', sqFilterPinned:'Pinned only', sqFilterMatched:'Matched', sqFilterNoMatch:'No matching sources',
    sqPinned:'Pinned', sqPinnedDesc:'Global pins may take delivery slots across categories. Category pins only move ahead of normal sources inside their own category, so a later category cannot bypass an earlier category. Both root and auth-link pins are merged and ordered by selection time. Use Pinned only, then click Unpin on a row to remove one.', sqOtherSources:'Quality Pool Sources', sqQualityPoolDesc:'Sources in the ordered quality pool and eligible for distribution. Pins only reorder eligible candidates and never bypass quality-pool, blocking, or count limits; blocked sources stay in this list but are excluded from every client output.', sqExcludedSources:'Sources Outside Quality Pool', sqExcludedDesc:'Searchable sources that were assessed but are outside the quality pool. Only confirmed invalid sources are excluded.', sqReasonJsUrlExcluded:'JS URL excluded', sqReasonTransient:'Transient failure', sqReasonTimeout:'Timeout', sqReasonUnusable:'Unusable', sqReasonNotInPool:'Not in quality pool', sqReasonOutsideQualityPool:'Outside quality pool',
    sqXmlSources:'XML Sources', sqXmlDesc:'TVBox type 0 XML interface sources. Quality grades only affect their order within this list.', sqJsonSources:'JSON / MacCMS Sources', sqJsonDesc:'TVBox type 1 JSON or MacCMS interface sources.', sqJarSources:'JAR / Extension Sources', sqJarDesc:'TVBox type 3 local JAR or remote extension sources, excluding JS URL entries.', sqJsSources:'JS URL Sources', sqJsDesc:'TVBox type 3 sources whose API is an HTTP(S) URL.', sqRemoteSources:'Remote Sources', sqRemoteDesc:'TVBox type 4 remote site sources.', sqUncategorizedSources:'Other Sources', sqUncategorizedDesc:'Sources whose interface type could not be classified. They are listed separately instead of being mixed into a quality grade.', sqXml:'XML', sqJson:'JSON / MacCMS', sqJar:'JAR / Extension', sqJs:'JS URL', sqRemote:'Remote', sqOther:'Other', sqUnavailableSources:'Unavailable Sources', sqUnavailableDesc:'Searchable sources that are blocked, confirmed invalid, or outside the current quality pool. Recoverable failures and timeouts remain eligible as low-priority fallbacks.', sqBlockedSources:'Blocked Sources', sqBlockedDescLong:'Blocked sources are excluded from all client outputs but remain here so they can be restored.',
    sqLeanRemoved:'lean-removed',
    channelProbeTitle:'Channel Speed Probe (Node/Docker)',
    channelProbeRepeatDaysLabel:'Repeat interval',
    channelProbeEvery:'Every', channelProbeDays:'days',
    channelProbeTimesLabel:'Run times',
    channelProbeTimesPlaceholder:'e.g. 05:00, 17:00',
    channelProbeSaveSchedule:'Save evaluation schedule',
    channelProbeEnable:'Enable full channel evaluation',
    channelProbeScheduleHint:'Use a repeat interval of 1 for daily evaluation; add multiple HH:MM values for multiple daily runs. A due evaluation waits for an in-progress aggregation to finish. Startup and post-aggregation checks only catch up overdue runs and never duplicate one. The manual button only rechecks due lines. Changing lines per channel re-slices the published ranking without probing.',
    channelProbeTrigger:'Run incremental check now', channelProbeRefresh:'Refresh probe status',
    channelProbeIdle:'Idle', channelProbeRunning:'Running', channelProbeDone:'Completed', channelProbeError:'Error',
    channelProbeState:'State', channelProbeProgress:'Progress', channelProbeCoverage:'Coverage',
    channelProbePhasePriority:'Testing priority lines', channelProbePhaseBackground:'Testing remaining lines', channelProbePhaseFinalizing:'Updating live output', channelProbeRemaining:'Unmeasured', channelProbeLastProgress:'Last progress',
    channelProbeTriggerSource:'Trigger', channelProbePriority:'Priority URLs',
    channelProbePriorityProbed:'Priority probed', channelProbeBackgroundProbed:'Background probed',
    channelProbeTriggerStartup:'Startup', channelProbeTriggerPostAggregation:'Post-aggregation',
    channelProbeTriggerManual:'Manual', channelProbeTriggerCron:'Scheduled', channelProbeTriggerBounded:'Worker',
    channelProbeChannels:'Channels', channelProbeDuration:'Duration', channelProbeFinished:'Finished at',
    channelProbeEvaluationMode:'Evaluation mode', channelProbeModeFull:'Full evaluation', channelProbeModeIncremental:'Incremental check',
    channelProbePublishedAt:'Published snapshot', channelProbeLastFullPublishedAt:'Last full evaluation', channelProbeSnapshotUrls:'Ranked URLs', channelProbeSnapshotVersion:'Snapshot version', channelProbePublishedInThisRun:'Published in this run', channelProbeYes:'Yes', channelProbeNo:'No',
    channelProbeLastRun:'Last scheduled run', channelProbeNextRun:'Next scheduled run', channelProbeRepeatSummary:'Schedule',
    channelProbeInvalidSchedule:'Enter 1-12 valid HH:MM times and a repeat interval from 1 to 30 days.',
    channelProbeStarted:'Probe started', channelProbeQueued:'Queued (another probe is running)', channelProbeDisabledFirst:'Enable probe first', channelProbeAlreadyRunning:'Already running',
    channelProbeCfOnly:'Only Node/Docker supports channel probing',
    liveStrategyTitle:'Live Output Strategy', liveToggleTitle:'Live Feature Toggle', liveToggleLabel:'Disable live aggregation (skip live merge, output empty lives)',
    liveStrategyDisabledHint:'Live aggregation is disabled. The options below are inactive until it is enabled again.',
    ignoreAggregatedLivesTitle:'Ignore Aggregated Lives', ignoreAggregatedLivesLabel:'Ignore live sources inside subscription configs (only use manually added live sources)',
    liveMergeModeTitle:'Live output mode (choose one)', liveMergeSeparated:'Separated: group by source', liveMergeMerged:'Merged: deduplicate channels by name', liveMergeSeparatedDesc:'Each live source is delivered and displayed independently.', liveMergeMergedDesc:'All sources are merged by channel name, with one aggregate live entry on the client.', liveMergeModeDesc:'The two modes are strictly exclusive: only the selected mode is delivered; separated and merged entries are never sent together.',
    liveUnifiedTitle:'Live Source Quality Pool & Delivery', liveUnifiedHint:'The candidate pool contains all aggregated live entries. The quality pool keeps every source that is not explicitly invalid, timed out, or blocked, including JAR/client-verified sources. Delivery uses unified quality ranking, or per-category ranking for detailed selection.', liveDistTitle:'Live Source Delivery', liveDistHint:'All aggregated live entries form the candidate pool; only explicitly invalid sources are excluded from the quality pool. Choose what to deliver by unified quality rank. A tighter, higher-quality set means faster startup and channel switching on clients.',
    liveDistFilterPh:'Search source name or URL...', liveDistCatAll:'All categories', liveDistSelectedAll:'All states',
    liveDistSelectedOnly:'Delivered only', liveDistSelectedExcluded:'Not delivered only', liveDistSelectedInvalid:'Explicitly invalid only',
    liveDistMode:'Delivery mode', liveDistModeSimple:'Simple: by quality-pool rank', liveDistModeCategory:'Detailed: per category',
    liveDistCountLabel:'Delivery count', liveDistCountAll:'All (-1)', liveDistCountNone:'Deliver none (0)', liveDistCountCustom:'Custom count',
    liveDistCountPh:'Count', liveDistChannelUrlLabel:'Lines per channel', liveDistChannelUrlAll:'All', liveDistChannelUrlCustom:'Custom count', liveDistChannelUrlPh:'Lines',
    liveDistChannelUrlHint:'In merged mode, lines are ranked within each channel before limiting. For example, 9 keeps the top 9 preferred lines for every channel; All keeps every preferred line.',
    liveDistSimpleHint:'Choosing “All” delivers the entire quality pool with no implicit truncation; the client receives every usable live source at once.',
    liveDistCategoryHint:'Set a delivery count per category; each category picks only its own top-ranked sources. Blank or “All” means unlimited; “None” excludes the category.',
    liveDistRecommended:'Use recommended', liveDistBucketAllSel:'Select all categories', liveDistBucketNoneSel:'Deselect all categories',
    liveDistAttachHint:'Attach to main config: when off, the main config carries no live sources, but /live and /lives stay available (auth still applies).',
    liveAttachRoot:'Root link attaches live sources', liveAttachAuth:'Auth links attach live sources by default',
    liveAttachLinkHint:'When attached, the client resolves live sources from the on-demand link alone; when detached, configure the standalone /live link instead.',
    liveAttachPerAuth:'On-demand link carries live sources', liveAttachPerAuthHint:'Each auth code can attach live sources independently; changes take effect after saving.',
    liveCopyLive:'Copy /live link', liveCopyLives:'Copy /lives link', liveCopyLiveJson:'Copy /live.json link',
    livePoolTitle:'Live source quality pool', livePoolHint:'Ranked by the unified quality order: currently healthy sources first, then proven fallbacks, then never-verified sources. Global pins consume slots in simple and category modes; category pins apply only in category mode. Use the Pinned only filter, then click Unpin on a row to remove one.',
    liveDistNoData:'No live source data yet. Run an aggregation first.', liveDistSelectedPinned:'Pinned only', liveMergeReportTitle:'Merge report', liveMergeReportEmpty:'No merge report yet.',
    liveCatCctv:'CCTV', liveCatSatellite:'Satellite', liveCatLocal:'Local', liveCatVariety:'Variety/Entertainment', liveCatSpecial:'4K/Special', liveCatIpv6:'IPv6', liveCatOther:'Other',
    liveDistBucketPh:'Count', liveTableRank:'Rank', liveTableSource:'Source', liveTableKind:'Origin', liveTableFormat:'Format', liveTableCategory:'Category', liveTableQuality:'Quality', liveTableHealth:'Health', liveTableChannels:'Channels', liveTablePlayable:'Playable', liveTableAd:'Ads', liveTableSpeed:'Download', liveTableChecked:'Last checked', liveTableAction:'Actions',
    liveKindAggregated:'Upstream', liveKindManual:'Manual', liveHealthHealthy:'Healthy', liveHealthUnhealthy:'Fallback', liveStateInvalid:'Invalid', liveStateSelected:'Delivered', liveStateExcluded:'Excluded', liveStateBlocked:'Blocked', liveStatePinned:'Pinned', liveStatePinnedGlobal:'Global pin', liveStatePinnedCategory:'Category pin',
    liveActionPin:'Pin', liveActionPinGlobal:'Pin globally', liveActionPinCategory:'Pin in category', liveActionUnpin:'Unpin', liveActionBlock:'Block', liveActionUnblock:'Unblock', liveActionVerify:'Verify now', liveVerifyRunning:'Verifying...', liveVerifyFailed:'Verification failed', liveDistSaved:'Saved', liveDistCandidates:'Candidates', liveDistDelivered:'Delivered', liveMergeSources:'sources', liveMergeAccepted:'accepted', liveMergeQualityPool:'quality pool', liveMergeGroups:'groups', liveMergeChannels:'channels', liveMergeUrls:'lines', liveMergeCacheHits:'cache hits', liveMergeCacheMisses:'cache misses', liveMergeFailed:'failed', liveMergeUpdated:'updated',
    liveAttachSaved:'Saved', liveDistRecommendedApplied:'Recommended values filled',
    smartBaseUrlTitle:'Smart Base URL', smartBaseUrlLabel:'Auto-detect client host for JAR/image URLs (LAN only, set DMZ=0 to allow public)',
    siteProbeTitle:'Site Content Probe & Auto Clean', probeDepthLabel:'Probe depth:',
    probeDeep:'Deep (validate content)', probeShallow:'Shallow (HTTP only)',
    autoCleanLabel:'Auto-blacklist after 5 consecutive failures (max 5/run)',
    siteProbeDesc:'Deep mode checks type0/type1 content validity. Failed sites get [⚠] marker after 3 failures.',
    credentialDistributionTitle:'Client Authentication & Source Distribution',
    credentialDistributionDesc:'Auth codes control which sources are served; the server never stores or injects cloud-drive credentials. With authentication off, the root link serves sources normally. With it on, the root link serves no sources and clients must use /auth/<code>/.',
    credentialSiteTypes:'Allowed site types',
    credentialRequireAuth:'Require an auth code; root link returns 401',
    credentialAuthCodes:'Client auth codes',
    credentialAuthCodesDesc:'Create one code per client or group. The client uses the shown /auth/<code>/ URL; each code has its own source policy.',
    credentialAddCode:'+ Add auth code',
    credentialNoCodes:'No auth codes yet. The root link serves the selected sources normally.',
    credentialCodeLabel:'Name / note',
    credentialCodeValue:'Auth code',
    sourceSelectionMode:'Source selection', sourceSelectionSimple:'Simple: top sources from the unified quality order', sourceSelectionCategory:'Detailed: choose a quantity for each category', rootSourceSelectionTitle:'Root link source selection', rootSourceSelectionHint:'Simple takes the first N sources from the unified quality order. Detailed takes the best N sources within each quality grade or source type.', rootSourceCount:'Source count', sourceCountPlaceholder:'Count',
    credentialCopyRoot:'Copy on-demand link',
    credentialCopyAuth:'Copy authenticated link',
    credentialCopyLive:'Copy live link',
    rootLinkTitle:'Root link',
    rootSourceCountInvalid:'Enter a valid source count (>= 1), or choose All / None.',
    credentialCopied:'Copied',
    credentialDelete:'Delete',
    credentialSaved:'Client authentication and source distribution saved',
    credentialRootRequired:'Enable at least one auth code before requiring authentication.',
    credentialCodeInvalid:'Auth code must be 1-64 characters: letters, numbers, underscore or hyphen.',
    credentialDefaultLabel:'Client',
    credentialRootPolicyFree:'Root link enabled',
    credentialBucketLimits:'Per-category limits',
    credentialBucketLimitsHint:'Each label shows the final distributable count for that category, including non-searchable JAR/plugin entries. Custom accepts 1 to that count; when both a quality grade and a site type are limited, the intersection is served. Choosing “none” removes that type completely and it is never silently restored.',
    sourceBucketAvailableCount:'{count} available',
    sourceBucketNoAvailable:'No sources',
    credentialBucketAll:'All / no limit',
    credentialBucketNone:'Do not serve',
    credentialBucketCustom:'Custom amount',
    credentialType0:'XML site',
    credentialType1:'JSON site (MacCMS)',
    credentialType3:'JAR / extension source',
    credentialType4:'Remote site',
    credentialTypeUnknown:'Other type',
    credentialUncategorizedZero:'Total and searchable source limits use the same all / none / custom choices.',
    authDefaultLabel:'Auth code', moreItems:'{count} more items not shown', noGroupRules:'No group rules yet', noAggregationLogs:'No aggregation logs yet.',
    logSources:'Source processing: {ok}/{total} succeeded', logSites:'Sites: {count}', logParses:'Parsers: {count}', logLives:'Live sources: {count}',
    logAdded:'Added: ', logRemoved:'Removed: ', logFailed:'Failed sources: ', logError:'Error: ', clearLogsConfirm:'Clear all aggregation logs?',
    selectedKeysPlaceholder:'Source identifier 1, source identifier 2', groupNamePlaceholder:'Name', groupKeywordsPlaceholder:'Keywords (comma-separated)',
    footer:'TVBox Source Aggregator &middot; Admin Console',
  },
  zh: {
    loginTitle:'管理登录', loginSubtitle:'TVBox 聚合器管理',
    invalidToken:'无效的令牌', enterToken:'请输入管理令牌', login:'登录',
    connectionFailed:'连接失败',
    headerLabel:'管理控制台', navConfigEditor:'配置编辑', navBuilder:'配置构建', navDashboard:'运行状态',
    tabSources:'点播源', tabMacCMS:'MacCMS', tabLive:'直播源', tabSettings:'设置', tabAggLogs:'日志', tabSourceDistribution:'源分发',
    showSourceSettings:'设置源选择', hideSourceSettings:'收起源选择', rootSourcePolicySummary:'根链接：{policy}', credentialConfiguredSources:'{count} 个鉴权码',
    aggLogsTitle:'聚合日志', clearLogs:'清空', liveLogsTitle:'实时日志', connectLogs:'连接', disconnectLogs:'断开',
    dedupConfigTitle:'相似名称去重', similarDedupLabel:'启用相似名称去重（保留最快）', dedupThreshold:'阈值',
    groupOrderTitle:'站点分组排序', groupOrderEnabled:'启用分组排序', groupOrderAdd:'+ 添加规则',
    bgSettingsTitle:'背景设置',
    addSource:'添加源', editSource:'修改源', edit:'修改', cancel:'取消', updating:'修改中...', sourceUpdated:'源已修改', aggregation:'聚合', sourcesList:'源列表',
    addMacCMS:'添加 MacCMS 源', editMacCMS:'修改 MacCMS 源', macCMSSourceUpdated:'MacCMS 源已修改', macCMSSources:'MacCMS 源列表',
    addLiveSource:'添加直播源', editLiveSource:'修改直播源', liveSourceUpdated:'直播源已修改', liveSources:'直播源列表',
    liveImportExport:'直播导入 / 导出', liveImportPlaceholder:'每行一个直播源：源名 URL / URL 源名 / 仅 URL；单行 URL 兼容直播源、TVBox 配置和远程配置。', liveListHelp:'每行一个直播源，支持“源名 URL”“URL 源名”或仅 URL；单行 URL 若返回 TVBox 配置会展开，否则直接作为直播源导入。也兼容旧版 JSON 和远程配置 URL。导入默认合并，重复 URL 会跳过。', liveImport:'导入直播源', liveExport:'导出直播源', liveImporting:'导入中...', liveImported:'直播源已导入', liveImportDuplicates:'条重复已跳过', liveImportParseFailed:'导入直播源失败',
    nameOptional:'名称（可选）', configJsonUrl:'TVBox 配置 JSON 地址',
    mcKeyPh:'源标识（如 hongniuzy）', mcNamePh:'名称', mcApiPh:'MacCMS API 地址',
    liveNamePh:'名称（如 iptv365）', liveUrlPh:'m3u/txt 地址',
    add:'添加', adding:'添加中...', batchImport:'批量导入 / 恢复',
    mcBatchPlaceholder:'每行一个 MacCMS 源：源名 API URL / API URL 源名 / 仅 URL；也可粘贴旧版 JSON 数组。',
    mcListHelp:'每行一个 MacCMS 源，支持“源名 API URL”“API URL 源名”或仅 URL；缺少源标识时自动生成唯一标识。导入默认合并，重复源标识或 API 地址会跳过。',
    submitBatch:'导入 / 恢复',refresh:'刷新', aggregateNow:'立即聚合', aggregateNowRunning:'聚合中...', running:'运行中...', remove:'删除', test:'测试',
    loadingStatus:'加载中...',
    lastUpdate:'上次更新: ', neverUpdated:'暂无成功更新时间', updateFailed:'最近聚合失败：',
    failedLoadStatus:'获取状态失败',
    noSources:'暂无源。请在上方添加。',
    noMacCMS:'暂无 MacCMS 源。请在上方添加。',
    noLives:'暂无直播源。请在上方添加。',
    failedLoad:'加载源失败',
    failedLoadMacCMS:'加载 MacCMS 源失败',
    failedLoadLives:'加载直播源失败',
    sourceAdded:'源已添加', sourceRemoved:'源已删除',
    networkError:'网络错误', testing:'测试中...',
    valid:'有效', invalidUnreachable:'无效/不可达',
    liveSourceAdded:'直播源已添加', removed:'已删除', disabledStatus:'已关闭', enable:'启用', disable:'关闭', sourceDisabled:'源已关闭', sourceEnabled:'源已启用',
    invalidJson:'无效的 JSON', mustBeArray:'必须是 JSON 数组',
    allFieldsRequired:'所有字段必填', importFailed:'导入失败',
    aggregationStarted:'聚合已开始', aggregationCompleted:'聚合已完成', aggregationAlreadyRunning:'聚合正在运行', refreshTimedOut:'聚合耗时过长，可能已卡住；状态会继续更新', refreshFailed:'刷新失败',
    importConfig:'批量导入', backupRestore:'源备份与恢复', backupHelp:'下载备份会保存全部影视源；恢复备份会覆盖当前列表，操作前请先下载备份。', import:'导入', importing:'导入中...', restoreBackup:'恢复备份', restoring:'恢复中...', chooseBackup:'选择备份文件', restoreFileLoaded:'已载入备份：', restoreBackupConfirm:'恢复将覆盖当前全部影视源配置，且无法撤销。确定继续吗？', restored:'备份已恢复', restoreFailed:'恢复失败', restoreInvalidJson:'这不是有效的源备份 JSON 文件。',
    importPlaceholder:'每行一个源：源名 URL / URL 源名 / 仅 URL；也可粘贴旧版 JSON 或远程配置 URL。',
    sourceListHelp:'每行一个源，支持“源名 URL”“URL 源名”或仅 URL；仅 URL 的单行仍按远程 TVBox 配置抓取。导入默认合并，重复 URL 会跳过。',
    importMulti:'检测到多仓', importSingle:'检测到单仓',
    importAdded:'已添加', importDuplicates:'重复跳过', importInvalid:'无效', importParseFailed:'解析失败',
    exportConfig:'下载备份', export:'下载备份', exporting:'导出中...', exported:'备份已下载', exportFailed:'导出失败',
    nameTransform:'名称定制', ntPrefix:'前缀', ntSuffix:'后缀',
    ntPromoReplace:'推广替换文字（留空则删除）', ntExtraPatterns:'额外清洗正则（每行一条）',
    ntPrefixPh:'如 【RioTV】', ntSuffixPh:'如  · 精选',
    ntPromoReplacePh:'如 精选推荐', ntExtraPatternsPh:'如 sponsor[：:]\\\\S+',
    updateScheduleTitle:'更新与质量计划',
    aggregationInterval:'聚合更新频率',
    cronTimeLabel:'每日执行时刻',
    intervalHoursUnit:'小时',
    cronTimeDailyOnly:'仅每天一次使用',
    qualityFollowAggregation:'聚合完成后重测质量池',
    updateScheduleDesc:'主聚合按选定频率执行；质量池重测跟随主聚合，避免同一时段重复探测和重复写 KV。全量分级是低频维护任务，用于回收长时间未参与聚合的源。Render/Node 的每日任务按所选时刻精确到分钟执行；Cloudflare 每小时检查一次，并在到达所选时刻后的首个整点执行。',
    cronInterval:'源聚合计划',
    speedTestToggle:'影视站点测速', speedTestLabel:'聚合时测速并剔除不可达的影视站点', speedTestDesc:'这里测试的是影视站点 API；与下方的搜索源质量分级、站点内容验活不是同一项任务。',
    edgeProxies:'边缘函数代理', edgeProxiesDesc:'配置边缘函数 URL，用于本地 Docker 模式的请求代理回退和图片 CDN 加速',
    storageStatus:'存储状态', storageStatusDesc:'显示远端持久化状态。Render 的本地 SQLite 只作为缓存，关键配置必须成功写入远端 KV 才算保存。',
    storageMode:'模式', storageRemoteConfigured:'已配置远端 KV', storageNamespace:'命名空间（已脱敏）', storageRemoteTimeout:'远端超时', storageLastRead:'最近远端读取', storageLastWrite:'最近远端写入', storagePendingWrites:'待同步写入', storageCoolingDown:'远端冷却中', storageLastError:'最近远端错误', storageSkippedLocalWrites:'已跳过本地缓存写入', storageLastSkippedKey:'最近跳过键', yes:'是', no:'否',
    refreshing:'刷新中...', loading:'加载中...',
    cronEvery1h:'每 1 小时', cronEvery3h:'每 3 小时', cronEvery6h:'每 6 小时',
    cronEvery12h:'每 12 小时', cronEveryDay:'每天一次',
    save:'保存', saving:'保存中...', saved:'已保存', saveFailed:'保存失败',
    noHealthData:'暂无数据', healthFails:'失败',
    healthLastOk:'最后成功',
    qualitySchedule:'搜索源质量分级',
    qualityEnabled:'启用定时分级',
    qualityTimes:'执行时间', qualityTimesPh:'例如 04:30, 16:30', qualityRepeatDays:'质量池重排周期（天）', qualityFullRepeatDays:'全量分级周期（天）',
    qualityRunPool:'重测质量池', qualityRunFull:'全量重测', qualityRunNow:'立即执行', qualityRefresh:'刷新分级状态', qualityStatusLabel:'状态', qualityStatusMode:'模式',
    qualityScheduleDesc:'分级在后台异步执行，点击后立即返回，不会阻塞网页或其他请求。日常重测质量池中的源；需要网盘登录、JAR 运行或其他客户端能力的源由应用端最终验证。网盘登录和凭证处理完全由应用端完成，服务端不会保存、下发或注入凭证。到达全量周期或质量池为空时自动全量分级。Cloudflare 和 Node/Render 都按小分片执行并在分片间让出事件循环；Node/Render 异常重启后会从已保存游标继续。',
    qualityGradeDesc:'质量分级（后台分块测速，不影响应用端启动速度）：优 ≤1000ms；良 1001-3000ms；可用 3001-6000ms。服务端只验证可直接请求的源；可搜索 JAR/客户端运行时源同样进入质量排序；根链接与鉴权码默认全部下发。临时失败和超时仍作为低优先级后备，只有确认失效或屏蔽的源会被排除。源类型与数量可在此按需设置。',
    qualityNoSnapshot:'尚无分级结果，先执行一次分级以建立质量池。',
    qualityStateIdle:'空闲', qualityStateRunning:'运行中', qualityStateDone:'已完成', qualityStateError:'错误',
    qualityLastRun:'上次执行', qualityNextRun:'下次执行', qualityLastFullRun:'上次全量', qualityNextFullRun:'下次全量', qualityNever:'从未',
    qualityGradesTitle:'质量分级', qualityRecommended:'推荐值', qualityRecParses:'解析器上限', sqCumulative:'累计', qualityUseRecommended:'填入推荐值', qualityRecommendedApplied:'已填入解析器推荐值，请点击解析器配额中的保存。', qualityActualCounts:'当前实际数量', sqStatsAssessed:'已评估源', sqStatsUsablePool:'质量池',
    qualityTimesHint:'按 QUALITY_TIMEZONE 配置的时区执行（默认 Asia/Shanghai，北京时间 UTC+8）。用英文逗号分隔的 HH:MM 时间点，每天最多 12 个。质量池重排周期表示每隔 N 天重测一次质量池源；全量分级周期表示每隔 N 天对所有可搜索源做一次完整分级。',
    qualityRunningNote:'分级正在后台运行，可继续使用本页面。',
    qualityScheduleSaved:'计划已保存', qualityReportRefreshed:'报告已刷新', qualityModePool:'质量池重测', qualityModeFull:'全量分级',
    searchQuota:'应用端解析器配额',
    maxParses:'解析器上限', autoSearchLimit:'自动安全配额', searchQuotaDesc:'这里只控制根配置下发的健康解析器数量；填 0 表示不限制。可搜索源的类型和数量由鉴权码设置决定，根链接不再按全局可搜索源上限裁剪。', sortSearchBySpeed:'按测速速度排序', sortSearchBySpeedDesc:'复用现有站点测速结果，将较快的源排在前面；不会额外发起测速请求。置顶源始终最前。', leanStartup:'轻量启动', leanStartupDesc:'轻量模式在根地址最多保留质量靠前的 20 个普通可搜索源，不主动下发未置顶的远程 JAR/扩展（type=3）源，以缩短影视仓/TVBox 启动时间；置顶源和本地/内联插件仍会保留，完整集合仍可通过 /config-full.json 获取。', maxStartupQuickSearchDesc:'根地址启动配置中保留的普通可搜索源数量，默认 20，0 表示不限制；未置顶的远程 type=3 插件不会在轻量启动中主动下发，置顶插件仍会保留，完整配置可通过 /config-full.json 获取。', startupOptimizationDesc:'根启动配置默认只保留前 20 个快速搜索源，不再主动下发未置顶的远程插件源。可搜索源的类型和数量由鉴权码按质量池顺序选择；/config-full.json 保留完整搜索源。', startupMode:'启动模式', startupModeLean:'轻量', startupModeFull:'完整', startupModeDesc:'轻量模式在根地址返回裁剪后的启动配置以加快启动；完整配置仍可通过 /config-full.json 获取。', pruneDeadParses:'剔除失效解析器', pruneDeadParsesDesc:'主动探测解析器地址并剔除确认超时或失效的项，避免客户端启动时逐个等待死解析器。',
    tabSearchQuota:'分级表',
    sqStatsCurrent:'当前实际数量', sqStatsSearchable:'可搜索源', sqStatsQuick:'快速搜索', sqStatsQuickLimit:'自动上限', sqStatsPool:'质量池', sqStatsServerVerified:'服务端已验证', sqStatsClientFallback:'客户端后备', sqStatsParsers:'解析器', sqStatsKept:'最终保留', sqStatsProbed:'探测', sqStatsRemoved:'剔除', sqStatsLimit:'上限', sqStatsUnlimited:'不限制', sqStatsQuality:'质量分级', sqStatsNoData:'执行聚合后显示质量分级和解析器数量。', sqPoolTotal:'质量池总数', sqStatsDistributable:'实际可下发', sqStatsBlocked:'黑名单屏蔽', sqQuality:'已分级',
    sqExcellent:'优', sqGood:'良', sqUsable:'可用', sqUntestable:'待客户端最终验证', sqTransient:'临时失败', sqTimeout:'超时', sqUnusable:'不可用', sqCumulative:'累计',
    sqReasonBlocked:'已屏蔽', sqReasonNotInFinal:'未进入最终列表', sqReasonNotSearchable:'不可搜索',
    sqKey:'源标识', sqName:'源名称', sqSource:'源类型', sqReason:'未入选原因', sqGrade:'质量等级 / 分数', sqSpeedStatus:'响应速度 / 可信度', sqRank:'总排名 / 分类排名', sqAction:'操作',
    sqRankingHint:'所有列表按质量池总排名排列；每个分类表同时显示该分类内排名。置顶源按实际选择置顶的时间排序；分类置顶只在本分类内优先，不突破分类下发优先级。', sqPin:'置顶', sqUnpin:'取消置顶', sqPinGlobal:'总榜置顶', sqPinCategory:'分类置顶', sqPinnedGlobal:'总榜置顶', sqPinnedCategory:'分类置顶',
    sqBlock:'屏蔽', sqUnblock:'取消屏蔽', sqBlocked:'已屏蔽', sqBlockedDesc:'屏蔽源不会下发到任何客户端，但仍保留在管理列表中，可随时恢复。可按名称或源标识搜索，并按质量等级或“已屏蔽”筛选。', sqSourceFilterPh:'搜索源名称或源标识...', sqFilterAll:'全部等级', sqFilterPinned:'仅置顶源', sqFilterMatched:'匹配', sqFilterNoMatch:'没有匹配的源',
    sqPinned:'置顶源', sqPinnedDesc:'总榜置顶可跨分类优先占用下发名额；分类置顶只在本分类内排到普通源之前，不能突破分类之间的下发优先级。根链接和鉴权链接的置顶合并后，按实际选择置顶的时间排序。使用“仅置顶源”筛选后，点击对应行的“取消置顶”即可移除。', sqOtherSources:'质量池源', sqQualityPoolDesc:'已进入统一质量排序、可参与下发选择的源。置顶只调整候选源顺序，不会绕过质量池、屏蔽或数量限制；屏蔽后仍保留在此列表，但不会下发到任何客户端。', sqExcludedSources:'质量池外源', sqExcludedDesc:'已经评估但未进入质量池的可搜索源；只有确认失效的源会被排除。', sqReasonJsUrlExcluded:'JS URL 已排除', sqReasonTransient:'临时失败', sqReasonTimeout:'超时', sqReasonUnusable:'不可用', sqReasonNotInPool:'不在质量池', sqReasonOutsideQualityPool:'质量池外',
    sqXmlSources:'XML 源', sqXmlDesc:'TVBox 0 类 XML 接口源；质量等级决定其在统一排序和 XML 分类中的位置。', sqJsonSources:'JSON / MacCMS 源', sqJsonDesc:'TVBox 1 类 JSON 或 MacCMS 接口源。', sqJarSources:'JAR / 扩展源', sqJarDesc:'TVBox 3 类本地 JAR 或远程扩展源，不包含 API 为 HTTP(S) 的 JS 地址源。', sqJsSources:'JS 地址源', sqJsDesc:'TVBox 3 类且 API 为 HTTP(S) 地址的 JS 接口源。', sqRemoteSources:'远程站点源', sqRemoteDesc:'TVBox 4 类远程站点源。', sqUncategorizedSources:'其他类型源', sqUncategorizedDesc:'无法按接口机制归入上述类型的源，单独列出，不与质量等级混在一起。', sqUnavailableSources:'不可用 / 未入选源', sqUnavailableDesc:'可搜索但已屏蔽、确认失效或不在当前质量池中的源；临时失败和超时仍作为低优先级后备保留。', sqBlockedSources:'屏蔽源', sqBlockedDescLong:'屏蔽源不会下发到任何客户端，但仍保留在管理列表中，可随时恢复。', sqXml:'XML', sqJson:'JSON / MacCMS', sqJar:'JAR / 扩展', sqJs:'JS 地址', sqRemote:'远程', sqOther:'其他',
    sqLeanRemoved:'轻量剔除',
    channelProbeTitle:'频道级测速（仅 Node/Docker）',
    channelProbeRepeatDaysLabel:'重复间隔',
    channelProbeEvery:'每', channelProbeDays:'天',
    channelProbeTimesLabel:'执行时间',
    channelProbeTimesPlaceholder:'例如 05:00, 17:00',
    channelProbeSaveSchedule:'保存评估计划',
    channelProbeEnable:'启用全量频道评估',
    channelProbeScheduleHint:'重复间隔为 1 即每天；执行时间可填写多个 HH:MM。若到点时正在聚合，会排队到聚合结束后执行。启动恢复和聚合完成只补跑已经到期的计划，不重复执行。手动按钮只补检到期线路；修改每频道线路数量只重新切片已发布榜单，不触发测速。',
    channelProbeTrigger:'立即增量补检', channelProbeRefresh:'刷新测速状态',
    channelProbeIdle:'空闲', channelProbeRunning:'运行中', channelProbeDone:'已完成', channelProbeError:'失败',
    channelProbeState:'状态', channelProbeProgress:'进度', channelProbeCoverage:'覆盖率',
    channelProbePhasePriority:'正在测速优先线路', channelProbePhaseBackground:'正在补测其余线路', channelProbePhaseFinalizing:'正在更新直播输出', channelProbeRemaining:'待测速', channelProbeLastProgress:'最近进度',
    channelProbeTriggerSource:'触发来源', channelProbePriority:'优先线路',
    channelProbePriorityProbed:'优先已测', channelProbeBackgroundProbed:'后台补测',
    channelProbeTriggerStartup:'启动', channelProbeTriggerPostAggregation:'聚合完成后',
    channelProbeTriggerManual:'手动', channelProbeTriggerCron:'定时', channelProbeTriggerBounded:'Worker',
    channelProbeChannels:'频道数', channelProbeDuration:'耗时', channelProbeFinished:'完成时间',
    channelProbeEvaluationMode:'评估类型', channelProbeModeFull:'全量评估', channelProbeModeIncremental:'增量补检',
    channelProbePublishedAt:'发布榜单时间', channelProbeLastFullPublishedAt:'最近全量评估', channelProbeSnapshotUrls:'榜单线路数', channelProbeSnapshotVersion:'榜单版本', channelProbePublishedInThisRun:'本轮是否发布', channelProbeYes:'是', channelProbeNo:'否',
    channelProbeLastRun:'上次计划执行', channelProbeNextRun:'下次计划执行', channelProbeRepeatSummary:'评估计划',
    channelProbeInvalidSchedule:'请填写 1-12 个有效的 HH:MM 时间，并将重复间隔设为 1-30 天。',
    channelProbeStarted:'测速已启动', channelProbeQueued:'已排队（当前有其他测速任务）', channelProbeDisabledFirst:'请先启用测速', channelProbeAlreadyRunning:'已在运行',
    channelProbeCfOnly:'仅 Node/Docker 支持频道级测速',
    liveStrategyTitle:'直播输出策略', liveToggleTitle:'直播功能', liveToggleLabel:'禁用直播聚合（跳过直播合并，输出空 lives）',
    liveStrategyDisabledHint:'直播聚合已禁用；重新启用前，下面的忽略直播源和合并模式选项不会生效。',
    ignoreAggregatedLivesTitle:'忽略配置中的直播源', ignoreAggregatedLivesLabel:'忽略第三方订阅配置自带的直播源（仅保留手动添加的直播源）',
    liveMergeModeTitle:'直播输出模式（二选一）', liveMergeSeparated:'分离模式：按源分组', liveMergeMerged:'合并模式：同名频道去重合并', liveMergeSeparatedDesc:'每个直播源独立下发与展示，适合按源排查和切换。', liveMergeMergedDesc:'所有源按频道名合并，客户端只加载一个聚合直播入口。', liveMergeModeDesc:'两种模式严格互斥：只会下发当前选中的一种入口，不会同时生成分离入口和合并入口。',
    liveUnifiedTitle:'直播源质量池与下发', liveUnifiedHint:'候选池汇总聚合后的全部直播入口；质量池仅排除明确失效、超时或屏蔽的源，待客户端验证的 JAR/需登录源不会被轻易淘汰。下发池按统一质量排名，或按分类各自排名选择，确保只下发对应范围中更优质的源。', liveDistTitle:'直播源下发', liveDistHint:'把聚合后的所有直播入口汇总为候选池，只有明确失效的源被排除在质量池之外；这里按统一质量排名选择下发源。下发的源越精炼优质，应用端启动与换台越快。',
    liveDistFilterPh:'搜索源名称或地址...', liveDistCatAll:'全部分类', liveDistSelectedAll:'全部状态',
    liveDistSelectedOnly:'仅已下发', liveDistSelectedExcluded:'仅未下发', liveDistSelectedInvalid:'仅明确失效',
    liveDistMode:'下发方式', liveDistModeSimple:'简单方式：按质量池总排名', liveDistModeCategory:'精细方式：按分类分别选择',
    liveDistCountLabel:'下发数量', liveDistCountAll:'全部（-1）', liveDistCountNone:'不下发（0）', liveDistCountCustom:'自定义数量',
    liveDistCountPh:'数量', liveDistChannelUrlLabel:'每频道线路数', liveDistChannelUrlAll:'全部', liveDistChannelUrlCustom:'自定义数量', liveDistChannelUrlPh:'线路数',
    liveDistChannelUrlHint:'合并模式按频道内质量排序后限制线路数；默认每频道保留优选的前 15 条线路，选择全部则保留所有优选线路。',
    liveDistSimpleHint:'选择“全部”即质量池全部下发，不做任何隐式截断；应用端会一次性获得所有可用直播源。',
    liveDistCategoryHint:'为每个分类分别设置下发数量；每个分类只在该分类自己的质量排名内取靠前的源。留空或选“全部”表示该分类不限制；“不下发”表示该分类不选择。',
    liveDistRecommended:'填入推荐值', liveDistBucketAllSel:'分类全选', liveDistBucketNoneSel:'分类全不选',
    liveDistAttachHint:'主配置附带：关闭后主配置不再携带直播，独立 /live、/lives 链接仍可用（受鉴权限制）。',
    liveAttachRoot:'根链接附带直播', liveAttachAuth:'鉴权链接默认附带直播',
    liveAttachLinkHint:'附带后应用端只需配置点播链接即可解析直播源；不附带时点播链接不含直播，可单独配置直播链接 /live。',
    liveAttachPerAuth:'点播链接附带直播源', liveAttachPerAuthHint:'每个鉴权码可独立设置是否附带直播，保存后即时生效。',
    liveCopyLive:'复制 /live 链接', liveCopyLives:'复制 /lives 链接', liveCopyLiveJson:'复制 /live.json 链接',
    livePoolTitle:'直播源质量池', livePoolHint:'按统一质量排名排列：当前健康优先，其次是有成功历史的可用后备，最后才是从未验证的源；明确失效不进入下发。总榜置顶在简单和分类模式下占位，分类置顶仅在分类模式下生效。可通过“仅置顶”筛选后逐行取消置顶。',
    liveDistNoData:'暂无直播源数据，请先执行一次聚合。', liveDistSelectedPinned:'仅置顶', liveMergeReportTitle:'合并报告', liveMergeReportEmpty:'暂无合并报告。',
    liveCatCctv:'央视', liveCatSatellite:'卫视', liveCatLocal:'地方', liveCatVariety:'轮播/娱乐', liveCatSpecial:'4K/特色', liveCatIpv6:'IPv6', liveCatOther:'其他',
    liveDistBucketPh:'数量', liveTableRank:'排名', liveTableSource:'源名', liveTableKind:'来源', liveTableFormat:'格式', liveTableCategory:'分类', liveTableQuality:'质量分', liveTableHealth:'健康', liveTableChannels:'频道数', liveTablePlayable:'可播率', liveTableAd:'广告率', liveTableSpeed:'下载耗时', liveTableChecked:'最近验证', liveTableAction:'操作',
    liveKindAggregated:'上游配置', liveKindManual:'手动添加', liveHealthHealthy:'健康', liveHealthUnhealthy:'后备', liveStateInvalid:'明确失效', liveStateSelected:'已下发', liveStateExcluded:'未下发', liveStateBlocked:'已屏蔽', liveStatePinned:'已置顶', liveStatePinnedGlobal:'总榜置顶', liveStatePinnedCategory:'分类置顶',
    liveActionPin:'置顶', liveActionPinGlobal:'总榜置顶', liveActionPinCategory:'分类置顶', liveActionUnpin:'取消置顶', liveActionBlock:'屏蔽', liveActionUnblock:'取消屏蔽', liveActionVerify:'立即验证', liveVerifyRunning:'验证中...', liveVerifyFailed:'验证失败', liveDistSaved:'已保存', liveDistCandidates:'候选池', liveDistDelivered:'下发池', liveMergeSources:'源', liveMergeAccepted:'接受', liveMergeQualityPool:'质量池', liveMergeGroups:'分组', liveMergeChannels:'频道', liveMergeUrls:'线路', liveMergeCacheHits:'缓存命中', liveMergeCacheMisses:'缓存未命中', liveMergeFailed:'失败', liveMergeUpdated:'更新时间',
    liveAttachSaved:'已保存', liveDistRecommendedApplied:'已填入推荐值',
    smartBaseUrlTitle:'智能地址响应', smartBaseUrlLabel:'根据客户端访问地址自动生成资源链接（仅局域网，设置 DMZ=0 允许公网）',
    siteProbeTitle:'站点内容验活与自动清理', probeDepthLabel:'验活深度：',
    probeDeep:'深度（验证内容有效性）', probeShallow:'浅层（仅 HTTP 可达）',
    autoCleanLabel:'连续失败 5 次自动屏蔽（每次最多 5 个）',
    siteProbeDesc:'深度模式会检查 0 类和 1 类站点是否返回有效内容。连续失败 3 次的站点会被标记 [⚠]。',
    credentialDistributionTitle:'客户端鉴权与源分发',
    credentialDistributionDesc:'鉴权码只控制下发哪些源，不再保存或注入任何网盘凭证。关闭强制鉴权时，根链接正常下发源；启用后根链接不下发源，必须使用 /auth/<鉴权码>/ 访问。',
    credentialSiteTypes:'允许的站点类型',
    credentialRequireAuth:'强制鉴权（根链接返回 401）',
    credentialAuthCodes:'客户端鉴权码',
    credentialAuthCodesDesc:'可给不同应用端或用户组分别建码。应用端填写卡片上生成的 /auth/<鉴权码>/ 链接，各码的源分发策略互不影响。',
    credentialAddCode:'+ 添加鉴权码',
    credentialNoCodes:'还没有鉴权码；根链接会正常下发所选源。',
    credentialCodeLabel:'名称 / 备注',
    credentialCodeValue:'鉴权码',
    sourceSelectionMode:'源选择方式', sourceSelectionSimple:'简单选择：按质量池总排序取前 N 个', sourceSelectionCategory:'精细选择：按分类分别取前 N 个', rootSourceSelectionTitle:'根链接源选择', rootSourceSelectionHint:'简单方式按统一质量排序从前向后取源；精细方式按质量等级和源类型分别取各自排序靠前的源。两种方式互斥。', rootSourceCount:'下发源数量', sourceCountPlaceholder:'数量',
    credentialCopyRoot:'复制点播链接',
    credentialCopyAuth:'复制鉴权链接',
    credentialCopyLive:'复制直播链接',
    rootLinkTitle:'根链接',
    rootSourceCountInvalid:'请输入有效的下发数量（≥1），或选择“全部 / 不下发”。',
    credentialDelete:'删除',
    credentialSaved:'客户端鉴权与源分发已保存',
    credentialRootRequired:'启用强制鉴权前，至少需要保留一个启用的鉴权码。',
    credentialCodeInvalid:'鉴权码需为 1-64 位字母、数字、下划线或连字符。',
    credentialCopied:'已复制',
    credentialDefaultLabel:'客户端',
    credentialRootPolicyFree:'根链接已启用',
    credentialBucketLimits:'分类源数量',
    credentialBucketLimitsHint:'每个分类后的数字是该分类最终可下发数量，已包含不可搜索的 JAR/插件；自定义范围为 1 到该数量。质量等级与站点类型同时设置时按交集下发；选择“不选”会彻底移除该类型，系统不会补回未选中的插件。未设置的项目默认全部下发，根链接与鉴权码规则一致。',
    sourceBucketAvailableCount:'{count} 个可用',
    sourceBucketNoAvailable:'无可用源',
    credentialBucketAll:'全选 / 不限',
    credentialBucketNone:'不选',
    credentialBucketCustom:'自定义数量',
    credentialType0:'XML 站点',
    credentialType1:'JSON 站点（MacCMS）',
    credentialType3:'JAR / 扩展源',
    credentialType4:'远程站点',
    credentialTypeUnknown:'其他类型',
    credentialUncategorizedZero:'总源和可搜索源上限也使用相同的全选、不选或自定义 N 选项。',
    authDefaultLabel:'鉴权码', moreItems:'还有 {count} 项未显示', noGroupRules:'暂无分组规则', noAggregationLogs:'暂无聚合日志。',
    logSources:'源处理：{ok}/{total} 个成功', logSites:'站点：{count}', logParses:'解析器：{count}', logLives:'直播源：{count}',
    logAdded:'新增：', logRemoved:'移除：', logFailed:'失败源：', logError:'错误：', clearLogsConfirm:'确定清空全部聚合日志吗？',
    connecting:'连接中', connected:'已连接', disconnected:'已断开', connectionFailed:'连接失败',
    selectedKeysPlaceholder:'源标识1，源标识2', groupNamePlaceholder:'名称', groupKeywordsPlaceholder:'关键词（用逗号分隔）',
    footer:'TVBox 源聚合器 &middot; 管理控制台',
  }
};

function t(key) { const l = getLang(); return translations[l]?.[key] || translations.en[key] || key; }

function doToggleLang() {
  const next = getLang() === 'zh' ? 'en' : 'zh';
  localStorage.setItem('lang', next);
  applyLang(translations, next);
  loadAll();
  updateLiveStrategyState();
}

// --- Auth ---
const auth = initAuth('loginInput', 'loginError', 'loginOverlay', 'mainContent', '/admin/sources', loadAll);

// --- Tab switching / lazy loading ---
const tabLoaders = {
  sources: async () => { await loadSourceHealth(); await Promise.all([loadSources(), loadStatus()]); },
  maccms: () => loadMacCMS(),
  live: () => Promise.all([loadLives(), loadLiveDisabled(), loadLiveMergeMode(), loadIgnoreAggregatedLives(), loadChannelProbe(), loadLiveDistribution(), loadLiveMergeReport()]),
  searchQuota: () => Promise.all([loadSearchQuota(), loadQualityReport()]),
  sourceDistribution: async () => { await Promise.all([loadSearchQuota(), loadLiveDistribution()]); await loadCredentialDistribution(); },
  settings: () => Promise.all([loadNameTransform(), loadBgSettings(), loadCronInterval(), loadSpeedTest(), loadEdgeProxies(), loadDedupConfig(), loadGroupOrder(), loadStorageDiagnostics(), loadSmartBaseUrl(), loadProbeDepth(), loadAutoClean()]),
  aggLogs: () => loadAggLogs(),
};
const loadedTabs = new Set();
const loadingTabs = new Map();

async function ensureTabLoaded(tab) {
  if (loadedTabs.has(tab)) return;
  if (loadingTabs.has(tab)) return loadingTabs.get(tab);
  const loader = tabLoaders[tab];
  if (!loader) return;
  const promise = Promise.resolve()
    .then(loader)
    .then(() => { loadedTabs.add(tab); })
    .catch(err => console.warn('[admin] failed to load tab:', tab, err))
    .finally(() => { loadingTabs.delete(tab); });
  loadingTabs.set(tab, promise);
  return promise;
}

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => {
    const id = 'panel' + tab.charAt(0).toUpperCase() + tab.slice(1);
    p.classList.toggle('active', p.id === id);
  });
  ensureTabLoaded(tab);
}

// --- Source health ---
let healthMap = {};

async function loadSourceHealth() {
  try {
    const res = await fetch('/source-status');
    const records = await res.json();
    healthMap = {};
    records.forEach(r => { healthMap[r.url] = r; });
  } catch {
    healthMap = {};
  }
}

// --- Load data ---
function loadAll() {
  // Render the admin shell immediately; all other tabs are fetched on first access.
  loadedTabs.clear();
  loadingTabs.clear();
  return ensureTabLoaded('sources');
}

async function loadStatus() {
  try {
    const res = await fetch('/status-data');
    const d = await res.json();
    const stats = d.sites + ' sites, ' + d.parses + ' parses, ' + d.lives + ' lives' + (d.liveSourceCount ? ', ' + d.liveSourceCount + ' live sources' : '') + (d.dirty ? ' | pending refresh' : '');
    const dateValue = d.lastUpdate && d.lastUpdate !== 'never' ? new Date(d.lastUpdate) : null;
    if (dateValue && !Number.isNaN(dateValue.getTime())) {
      const fmt = dateValue.toLocaleString('zh-CN', {
        year:'numeric', month:'2-digit', day:'2-digit',
        hour:'2-digit', minute:'2-digit', second:'2-digit',
        hour12: false
      });
      $('aggStatus').textContent = t('lastUpdate') + fmt + ' | ' + stats;
      $('aggStatus').className = 'status-text';
    } else {
      $('aggStatus').textContent = t('neverUpdated') + ' | ' + stats + (d.lastUpdateError ? ' | ' + t('updateFailed') + d.lastUpdateError : '');
      $('aggStatus').className = 'status-text error';
    }
  } catch {
    $('aggStatus').textContent = t('failedLoadStatus');
    $('aggStatus').className = 'status-text error';
  }
}

async function loadSources() {
  const list = $('sourceList');
  try {
    const res = await auth.authFetch('/admin/sources');
    const sources = await res.json();
    $('sourceCount').textContent = sources.length;
    $('badgeSources').textContent = sources.length;

    if (sources.length === 0) {
      list.innerHTML = '<div class="empty">' + t('noSources') + '</div>';
      return;
    }

    list.innerHTML = sources.map(s => {
      const h = healthMap[s.url];
      const level = s.disabled ? 'disabled' : (!h ? 'unknown'
        : h.consecutiveFailures >= 5 ? 'error'
        : h.consecutiveFailures >= 3 ? 'warn' : 'ok');
      const tip = s.disabled ? t('disabledStatus') : (!h ? t('noHealthData')
        : h.latestStatus + ' | ' + t('healthFails') + ': ' + h.consecutiveFailures +
          (h.lastSuccessTime ? ' | ' + t('healthLastOk') + ': ' + new Date(h.lastSuccessTime).toLocaleString() : ''));

      return \`<div class="source-item" \${s.disabled ? 'style="opacity:0.6"' : ''}>
        <span class="source-health-dot \${level}" data-tooltip="\${esc(tip)}"></span>
        <div class="source-info">
          <div class="source-name">\${esc(s.name || 'Unnamed')}\${s.configKey ? ' 🔑' : ''}</div>
          <div class="source-url">\${esc(s.url)}</div>
        </div>
        <div class="source-actions" style="display:flex;gap:6px">
          <button class="btn btn-sm" onclick="toggleSource('\${esc(s.url)}', \${!s.disabled})">\${s.disabled ? t('enable') : t('disable')}</button>
          <button class="btn btn-sm" onclick="startEditSource('\${esc(s.name || \'\')}', '\${esc(s.url)}', '\${esc(s.configKey || \'\')}')">\${t('edit')}</button>
          <button class="btn btn-sm btn-danger" onclick="removeSource('\${esc(s.url)}')">\${t('remove')}</button>
        </div>
      </div>\`;
    }).join('');
  } catch {
    list.innerHTML = '<div class="empty">' + t('failedLoad') + '</div>';
  }
}

async function responseError(res, fallback) {
  let text = '';
  try { text = await res.text(); } catch {}
  if (text) {
    try {
      const data = JSON.parse(text);
      if (data && typeof data === 'object') {
        if (typeof data.error === 'string' && data.error) return data.error;
        if (typeof data.detail === 'string' && data.detail) return data.detail;
      }
    } catch {}
    return text.slice(0, 300);
  }
  return fallback;
}
async function toggleSource(url, disabled) {
  try {
    const res = await auth.authFetch('/admin/sources/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, disabled })
    });
    if (res.ok) {
      toast(disabled ? t('sourceDisabled') : t('sourceEnabled'));
      loadSources();
    } else {
      toast(await responseError(res, t('saveFailed')), 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  }
}

let editingOldUrl = null;

function startEditSource(name, url, configKey) {
  editingOldUrl = url;
  $('addName').value = name;
  $('addUrl').value = url;
  $('addConfigKey').value = configKey;

  const titleEl = $('sourceFormTitle');
  if (titleEl) {
    titleEl.dataset.i18n = 'editSource';
    titleEl.textContent = t('editSource');
  }

  const buttonsEl = $('sourceFormButtons');
  if (buttonsEl) {
    buttonsEl.innerHTML = '<button class="btn" id="addBtn" onclick="addSource()" data-i18n="save">' + t('save') + '</button> ' +
      '<button class="btn secondary" onclick="cancelEditSource()" data-i18n="cancel">' + t('cancel') + '</button>';
  }
  $('addName').focus();
}

function cancelEditSource() {
  editingOldUrl = null;
  $('addName').value = '';
  $('addUrl').value = '';
  $('addConfigKey').value = '';

  const titleEl = $('sourceFormTitle');
  if (titleEl) {
    titleEl.dataset.i18n = 'addSource';
    titleEl.textContent = t('addSource');
  }

  const buttonsEl = $('sourceFormButtons');
  if (buttonsEl) {
    buttonsEl.innerHTML = '<button class="btn" id="addBtn" onclick="addSource()" data-i18n="add">' + t('add') + '</button>';
  }
}

// --- Add source ---
async function addSource() {
  const url = $('addUrl').value.trim();
  if (!url) { $('addUrl').focus(); return; }
  const name = $('addName').value.trim() || '';
  const configKey = $('addConfigKey').value.trim() || '';

  const btn = $('addBtn');
  const isEdit = editingOldUrl !== null;
  btn.textContent = isEdit ? t('updating') : t('adding');
  btn.className = 'btn loading';

  try {
    const payload = isEdit ? { oldUrl: editingOldUrl, name, url } : { name, url };
    if (configKey) payload.configKey = configKey;
    const res = await auth.authFetch('/admin/sources', {
      method: isEdit ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      toast(isEdit ? t('sourceUpdated') : t('sourceAdded'));
      if (isEdit) {
        cancelEditSource();
      } else {
        $('addUrl').value = '';
        $('addName').value = '';
        $('addConfigKey').value = '';
      }
      loadSources();
    } else {
      toast(await responseError(res, isEdit ? t('saveFailed') : t('failedLoad')), 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  }

  const finalBtn = $('addBtn');
  if (finalBtn) {
    finalBtn.textContent = editingOldUrl !== null ? t('save') : t('add');
    finalBtn.className = 'btn';
  }
}

// --- Remove source ---
async function removeSource(url) {
  try {
    const res = await auth.authFetch('/admin/sources', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    if (res.ok) {
      toast(t('sourceRemoved'));
      loadSources();
    } else {
      toast(await responseError(res, t('remove')), 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  }
}

// --- MacCMS ---
async function loadMacCMS() {
  const list = $('mcList');
  try {
    const res = await auth.authFetch('/admin/maccms');
    const sources = await res.json();
    $('mcCount').textContent = sources.length;
    $('badgeMacCMS').textContent = sources.length;

    if (sources.length === 0) {
      list.innerHTML = '<div class="empty">' + t('noMacCMS') + '</div>';
      return;
    }

    list.innerHTML = sources.map(s => \`
      <div class="source-item" \${s.disabled ? 'style="opacity:0.6"' : ''}>
        <span class="source-tag manual">\${esc(s.key)}</span>
        <div class="source-info">
          <div class="source-name">\${esc(s.name)}</div>
          <div class="source-url">\${esc(s.api)}</div>
        </div>
        <div class="source-actions" style="display:flex;gap:6px">
          <button class="btn btn-sm" onclick="toggleMC('\${esc(s.key)}', \${!s.disabled})">\${s.disabled ? t('enable') : t('disable')}</button>
          <button class="btn btn-sm" onclick="startEditMC('\${esc(s.key)}', '\${esc(s.name)}', '\${esc(s.api)}')">\${t('edit')}</button>
          <button class="btn btn-sm" onclick="validateMC('\${esc(s.api)}')">\${t('test')}</button>
          <button class="btn btn-sm btn-danger" onclick="removeMC('\${esc(s.key)}')">\${t('remove')}</button>
        </div>
      </div>
    \`).join('');
  } catch {
    list.innerHTML = '<div class="empty">' + t('failedLoadMacCMS') + '</div>';
  }
}

async function toggleMC(key, disabled) {
  try {
    const res = await auth.authFetch('/admin/maccms/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, disabled })
    });
    if (res.ok) {
      toast(disabled ? t('sourceDisabled') : t('sourceEnabled'));
      loadMacCMS();
    } else {
      const d = await res.json();
      toast(d.error || 'Failed', 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  }
}

let editingMCOldKey = null;

function startEditMC(key, name, api) {
  editingMCOldKey = key;
  $('mcKey').value = key;
  $('mcName').value = name;
  $('mcApi').value = api;

  const titleEl = $('mcFormTitle');
  if (titleEl) {
    titleEl.dataset.i18n = 'editMacCMS';
    titleEl.textContent = t('editMacCMS');
  }

  const buttonsEl = $('mcFormButtons');
  if (buttonsEl) {
    buttonsEl.innerHTML = '<button class="btn" id="mcAddBtn" onclick="addMacCMS()" data-i18n="save">' + t('save') + '</button> ' +
      '<button class="btn secondary" onclick="cancelEditMC()" data-i18n="cancel">' + t('cancel') + '</button>';
  }
  $('mcKey').focus();
}

function cancelEditMC() {
  editingMCOldKey = null;
  $('mcKey').value = '';
  $('mcName').value = '';
  $('mcApi').value = '';

  const titleEl = $('mcFormTitle');
  if (titleEl) {
    titleEl.dataset.i18n = 'addMacCMS';
    titleEl.textContent = t('addMacCMS');
  }

  const buttonsEl = $('mcFormButtons');
  if (buttonsEl) {
    buttonsEl.innerHTML = '<button class="btn" id="mcAddBtn" onclick="addMacCMS()" data-i18n="add">' + t('add') + '</button>';
  }
}

// --- Add MacCMS ---
async function addMacCMS() {
  const key = $('mcKey').value.trim();
  const name = $('mcName').value.trim();
  const api = $('mcApi').value.trim();
  if (!key || !name || !api) { toast(t('allFieldsRequired'), 'error'); return; }

  const btn = $('mcAddBtn');
  const isEdit = editingMCOldKey !== null;
  btn.textContent = isEdit ? t('updating') : t('adding');
  btn.className = 'btn loading';

  try {
    const payload = isEdit ? { oldKey: editingMCOldKey, key, name, api } : { key, name, api };
    const res = await auth.authFetch('/admin/maccms', {
      method: isEdit ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (res.ok) {
      toast(isEdit ? t('macCMSSourceUpdated') : 'Added ' + (d.added || 1) + ' MacCMS source(s)');
      if (isEdit) {
        cancelEditMC();
      } else {
        $('mcKey').value = '';
        $('mcName').value = '';
        $('mcApi').value = '';
      }
      loadMacCMS();
    } else {
      toast(d.error || (isEdit ? t('saveFailed') : 'Failed'), 'error');
    }
  } catch { toast(t('networkError'), 'error'); }

  const finalBtn = $('mcAddBtn');
  if (finalBtn) {
    finalBtn.textContent = editingMCOldKey !== null ? t('save') : t('add');
    finalBtn.className = 'btn';
  }
}

async function removeMC(key) {
  try {
    const res = await auth.authFetch('/admin/maccms', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key })
    });
    if (res.ok) { toast('Removed'); loadMacCMS(); }
    else { const d = await res.json(); toast(d.error || 'Failed', 'error'); }
  } catch { toast(t('networkError'), 'error'); }
}

async function validateMC(api) {
  toast(t('testing'));
  try {
    const res = await auth.authFetch('/admin/maccms/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api })
    });
    const d = await res.json();
    toast(d.valid ? t('valid') : t('invalidUnreachable'), d.valid ? 'success' : 'error');
  } catch { toast(t('networkError'), 'error'); }
}

async function batchImportMacCMS() {
  const input = $('mcBatchInput').value.trim();
  if (!input) { $('mcBatchInput').focus(); return; }

  const btn = $('mcBatchBtn');
  const result = $('mcBatchResult');
  btn.textContent = t('importing');
  btn.className = 'btn btn-sm loading';
  result.textContent = '';

  try {
    const res = await auth.authFetch('/admin/maccms/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, mode: 'merge' })
    });
    const d = await res.json();
    if (res.ok) {
      result.textContent = d.added + ' ' + t('importAdded') + (d.duplicates > 0 ? ', ' + d.duplicates + ' ' + t('importDuplicates') : '') + (Array.isArray(d.invalid) && d.invalid.length > 0 ? ', ' + d.invalid.length + ' ' + t('importInvalid') : '');
      result.className = 'status-text success';
      if (d.added > 0) {
        $('mcBatchInput').value = '';
        loadMacCMS();
      }
    } else {
      result.textContent = d.error || t('importFailed');
      result.className = 'status-text error';
    }
  } catch {
    result.textContent = t('networkError');
    result.className = 'status-text error';
  }

  btn.textContent = t('submitBatch');
  btn.className = 'btn btn-sm';
}

async function exportMacCMS() {
  const btn = $('mcExportBtn');
  const result = $('mcBatchResult');
  btn.textContent = t('exporting');
  btn.className = 'btn btn-sm loading';
  result.textContent = '';

  try {
    const res = await auth.authFetch('/admin/maccms/export');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || t('exportFailed'));
    const items = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : null);
    if (!items) throw new Error(t('exportFailed'));
    downloadJson(exportFilename('maccms-sources'), Array.isArray(data) ? data : data);
    result.textContent = t('exported') + ' (' + items.length + ')';
    result.className = 'status-text success';
  } catch (err) {
    const message = err instanceof Error ? err.message : t('exportFailed');
    result.textContent = message;
    result.className = 'status-text error';
  }

  btn.textContent = t('export');
  btn.className = 'btn btn-sm';
}

// --- Live Sources ---
async function loadLives() {
  const list = $('liveList');
  try {
    const res = await auth.authFetch('/admin/lives');
    const entries = await res.json();
    $('liveCount').textContent = entries.length;
    $('badgeLive').textContent = entries.length;

    if (entries.length === 0) {
      list.innerHTML = '<div class="empty">' + t('noLives') + '</div>';
      return;
    }

    list.innerHTML = entries.map(s => \`
      <div class="source-item" \${s.disabled ? 'style="opacity:0.6"' : ''}>
        <span class="source-tag manual">LIVE</span>
        <div class="source-info">
          <div class="source-name">\${esc(s.name || 'Unnamed')}</div>
          <div class="source-url">\${esc(s.url)}</div>
        </div>
        <div class="source-actions" style="display:flex;gap:6px">
          <button class="btn btn-sm" onclick="toggleLive('\${esc(s.url)}', \${!s.disabled})">\${s.disabled ? t('enable') : t('disable')}</button>
          <button class="btn btn-sm" onclick="startEditLive('\${esc(s.name || \'\')}', '\${esc(s.url)}')">\${t('edit')}</button>
          <button class="btn btn-sm btn-danger" onclick="removeLive('\${esc(s.url)}')">\${t('remove')}</button>
        </div>
      </div>
    \`).join('');
  } catch {
    list.innerHTML = '<div class="empty">' + t('failedLoadLives') + '</div>';
  }
}

async function toggleLive(url, disabled) {
  try {
    const res = await auth.authFetch('/admin/lives/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, disabled })
    });
    if (res.ok) {
      toast(disabled ? t('sourceDisabled') : t('sourceEnabled'));
      loadLives();
    } else {
      const d = await res.json();
      toast(d.error || 'Failed', 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  }
}

let editingLiveOldUrl = null;

function startEditLive(name, url) {
  editingLiveOldUrl = url;
  $('liveName').value = name;
  $('liveUrl').value = url;

  const titleEl = $('liveFormTitle');
  if (titleEl) {
    titleEl.dataset.i18n = 'editLiveSource';
    titleEl.textContent = t('editLiveSource');
  }

  const buttonsEl = $('liveFormButtons');
  if (buttonsEl) {
    buttonsEl.innerHTML = '<button class="btn" id="liveAddBtn" onclick="addLive()" data-i18n="save">' + t('save') + '</button> ' +
      '<button class="btn secondary" onclick="cancelEditLive()" data-i18n="cancel">' + t('cancel') + '</button>';
  }
  $('liveName').focus();
}

function cancelEditLive() {
  editingLiveOldUrl = null;
  $('liveName').value = '';
  $('liveUrl').value = '';

  const titleEl = $('liveFormTitle');
  if (titleEl) {
    titleEl.dataset.i18n = 'addLiveSource';
    titleEl.textContent = t('addLiveSource');
  }

  const buttonsEl = $('liveFormButtons');
  if (buttonsEl) {
    buttonsEl.innerHTML = '<button class="btn" id="liveAddBtn" onclick="addLive()" data-i18n="add">' + t('add') + '</button>';
  }
}

// --- Add live source ---
async function addLive() {
  const url = $('liveUrl').value.trim();
  if (!url) { $('liveUrl').focus(); return; }
  const name = $('liveName').value.trim() || '';

  const btn = $('liveAddBtn');
  const isEdit = editingLiveOldUrl !== null;
  btn.textContent = isEdit ? t('updating') : t('adding');
  btn.className = 'btn loading';

  try {
    const payload = isEdit ? { oldUrl: editingLiveOldUrl, name, url } : { name, url };
    const res = await auth.authFetch('/admin/lives', {
      method: isEdit ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (res.ok) {
      toast(isEdit ? t('liveSourceUpdated') : t('liveSourceAdded'));
      if (isEdit) {
        cancelEditLive();
      } else {
        $('liveUrl').value = '';
        $('liveName').value = '';
      }
      loadLives();
    } else {
      toast(d.error || (isEdit ? t('saveFailed') : 'Failed to add'), 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  }

  const finalBtn = $('liveAddBtn');
  if (finalBtn) {
    finalBtn.textContent = editingLiveOldUrl !== null ? t('save') : t('add');
    finalBtn.className = 'btn';
  }
}

async function removeLive(url) {
  try {
    const res = await auth.authFetch('/admin/lives', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    if (res.ok) { toast(t('removed')); loadLives(); }
    else { const d = await res.json(); toast(d.error || 'Failed', 'error'); }
  } catch { toast(t('networkError'), 'error'); }
}

// --- Import Config ---
async function importConfig() {
  const input = $('importInput').value.trim();
  if (!input) { $('importInput').focus(); return; }

  const btn = $('importBtn');
  const result = $('importResult');
  btn.textContent = t('importing');
  btn.className = 'btn btn-sm loading';
  result.textContent = '';

  try {
    const res = await auth.authFetch('/admin/sources/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, mode: 'merge' })
    });
    const d = await res.json();
    if (res.ok) {
      const typeLabel = d.type === 'multi' ? t('importMulti') : d.type === 'list' || d.type === 'backup' ? t('importConfig') : t('importSingle');
      result.textContent = typeLabel + ': ' + d.added + ' ' + t('importAdded') + (d.duplicates > 0 ? ', ' + d.duplicates + ' ' + t('importDuplicates') : '') + (Array.isArray(d.invalid) && d.invalid.length > 0 ? ', ' + d.invalid.length + ' ' + t('importInvalid') : '');
      result.className = 'status-text success';
      if (d.added > 0) {
        $('importInput').value = '';
        loadSources();
      }
    } else {
      result.textContent = d.error || t('importParseFailed');
      result.className = 'status-text error';
    }
  } catch {
    result.textContent = t('networkError');
    result.className = 'status-text error';
  }

  btn.textContent = t('import');
  btn.className = 'btn btn-sm';
}

// --- Restore Config (replace mode) ---
function loadRestoreFile(input) {
  const file = input && input.files && input.files[0];
  const nameEl = $('restoreFileName');
  const result = $('importResult');
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    $('importInput').value = typeof reader.result === 'string' ? reader.result : '';
    if (nameEl) nameEl.textContent = t('restoreFileLoaded') + ' ' + file.name;
    result.textContent = '';
    result.className = 'status-text';
  };
  reader.onerror = () => {
    if (nameEl) nameEl.textContent = '';
    result.textContent = t('restoreFailed');
    result.className = 'status-text error';
  };
  reader.readAsText(file, 'utf-8');
  input.value = '';
}

async function restoreSources() {
  const input = $('importInput').value.trim();
  if (!input) { $('importInput').focus(); return; }
  let parsed;
  try { parsed = JSON.parse(input); } catch {
    $('importResult').textContent = t('restoreInvalidJson');
    $('importResult').className = 'status-text error';
    return;
  }
  if (!parsed || typeof parsed !== 'object' || parsed.type !== 'tvbox-sources' || !Array.isArray(parsed.items)) {
    $('importResult').textContent = t('restoreInvalidJson');
    $('importResult').className = 'status-text error';
    return;
  }
  if (!window.confirm(t('restoreBackupConfirm'))) return;
  const btn = $('restoreBtn');
  const result = $('importResult');
  btn.textContent = t('restoring');
  btn.className = 'btn btn-sm loading';
  result.textContent = '';
  result.className = 'status-text';
  try {
    const res = await auth.authFetch('/admin/sources/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, mode: 'replace' })
    });
    const d = await res.json();
    if (res.ok) {
      result.textContent = t('restored') + ': ' + d.added + ' ' + t('importAdded') + (d.duplicates > 0 ? ', ' + d.duplicates + ' ' + t('importDuplicates') : '') + (Array.isArray(d.invalid) && d.invalid.length > 0 ? ', ' + d.invalid.length + ' ' + t('importInvalid') : '');
      result.className = 'status-text success';
      $('importInput').value = '';
      const nameEl = $('restoreFileName');
      if (nameEl) nameEl.textContent = '';
      await loadSources();
      await loadSourceHealth();
      toast(t('restored'));
    } else {
      result.textContent = d.error || t('restoreFailed');
      result.className = 'status-text error';
    }
  } catch {
    result.textContent = t('networkError');
    result.className = 'status-text error';
  }
  btn.textContent = t('restoreBackup');
  btn.className = 'btn btn-sm';
}

// --- Import / Export helpers ---
function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportFilename(prefix) {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate());
  return prefix + '-' + stamp + '.json';
}

async function exportConfig() {
  const btn = $('exportBtn');
  const result = $('importResult');
  if (btn) {
    btn.textContent = t('exporting');
    btn.className = 'btn btn-sm loading';
  }
  if (result) result.textContent = '';

  try {
    const res = await auth.authFetch('/admin/sources/export');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || t('exportFailed'));
    const items = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : null);
    if (!items) throw new Error(t('exportFailed'));
    downloadJson(exportFilename('tvbox-sources'), Array.isArray(data) ? data : data);
    if (result) {
      result.textContent = t('exported') + ' (' + items.length + ')';
      result.className = 'status-text success';
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : t('exportFailed');
    if (result) {
      result.textContent = message;
      result.className = 'status-text error';
    }
  }

  if (btn) {
    btn.textContent = t('export');
    btn.className = 'btn btn-sm';
  }
}

async function importLives() {
  const input = $('liveImportInput').value.trim();
  if (!input) { $('liveImportInput').focus(); return; }

  const btn = $('liveImportBtn');
  const result = $('liveImportResult');
  btn.textContent = t('liveImporting');
  btn.className = 'btn btn-sm loading';
  result.textContent = '';

  try {
    const res = await auth.authFetch('/admin/lives/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, mode: 'merge' })
    });
    const d = await res.json();
    if (res.ok) {
      result.textContent = d.added + ' ' + t('importAdded') + (d.duplicates > 0 ? ', ' + d.duplicates + ' ' + t('liveImportDuplicates') : '') + (Array.isArray(d.invalid) && d.invalid.length > 0 ? ', ' + d.invalid.length + ' ' + t('importInvalid') : '');
      result.className = 'status-text success';
      if (d.added > 0) {
        $('liveImportInput').value = '';
        loadLives();
      }
    } else {
      result.textContent = d.error || t('liveImportParseFailed');
      result.className = 'status-text error';
    }
  } catch {
    result.textContent = t('networkError');
    result.className = 'status-text error';
  }

  btn.textContent = t('liveImport');
  btn.className = 'btn btn-sm';
}

async function exportLives() {
  const btn = $('liveExportBtn');
  const result = $('liveImportResult');
  btn.textContent = t('exporting');
  btn.className = 'btn btn-sm loading';
  result.textContent = '';

  try {
    const res = await auth.authFetch('/admin/lives/export');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || t('exportFailed'));
    const items = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : null);
    if (!items) throw new Error(t('exportFailed'));
    downloadJson(exportFilename('live-sources'), Array.isArray(data) ? data : data);
    result.textContent = t('exported') + ' (' + items.length + ')';
    result.className = 'status-text success';
  } catch (err) {
    const message = err instanceof Error ? err.message : t('exportFailed');
    result.textContent = message;
    result.className = 'status-text error';
  }

  btn.textContent = t('liveExport');
  btn.className = 'btn btn-sm';
}

// --- Storage Diagnostics ---
function fmtStorageTime(value) {
  if (!value) return '-';
  try { return new Date(value).toLocaleString(); } catch { return String(value); }
}
async function loadStorageDiagnostics() {
  const box = $('storageDiagnostics');
  if (!box) return;
  box.textContent = t('loading');
  try {
    const res = await auth.authFetch('/admin/storage-diagnostics');
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || t('failedLoadStatus'));
    const lines = [];
    lines.push(t('storageMode') + ': ' + (d.mode || 'direct'));
    lines.push(t('storageRemoteConfigured') + ': ' + (d.remoteConfigured ? t('yes') : t('no')));
    if (d.namespace) lines.push(t('storageNamespace') + ': ' + String(d.namespace));
    if (d.remoteTimeoutMs) lines.push(t('storageRemoteTimeout') + ': ' + String(d.remoteTimeoutMs) + ' ms');
    lines.push(t('storageLastRead') + ': ' + fmtStorageTime(d.lastRemoteReadAt));
    lines.push(t('storageLastWrite') + ': ' + fmtStorageTime(d.lastRemoteWriteAt));
    lines.push(t('storagePendingWrites') + ': ' + String(d.pendingWrites ?? 0));
    lines.push(t('storageCoolingDown') + ': ' + (d.remoteCoolingDown ? t('yes') : t('no')));
    if (d.skippedLocalOnlyWrites !== undefined) lines.push(t('storageSkippedLocalWrites') + ': ' + String(d.skippedLocalOnlyWrites));
    if (d.lastSkippedLocalOnlyKey) lines.push(t('storageLastSkippedKey') + ': ' + String(d.lastSkippedLocalOnlyKey));
    if (d.lastRemoteError) lines.push(t('storageLastError') + ': ' + String(d.lastRemoteError));
    box.textContent = lines.join(String.fromCharCode(10));
    box.className = d.lastRemoteError || d.remoteCoolingDown ? 'status-text error' : '';
  } catch (err) {
    box.textContent = (err && err.message) ? err.message : t('failedLoadStatus');
    box.className = 'status-text error';
  }
}
// --- Name Transform ---
async function loadNameTransform() {
  try {
    const res = await auth.authFetch('/admin/name-transform');
    if (!res.ok) return;
    const d = await res.json();
    $('ntPrefix').value = d.prefix || '';
    $('ntSuffix').value = d.suffix || '';
    $('ntPromoReplace').value = d.promoReplacement || '';
    $('ntExtraPatterns').value = (d.extraCleanPatterns || []).join('\\n');
  } catch {}
}

async function saveNameTransform() {
  const btn = $('ntSaveBtn');
  const status = $('ntStatus');
  btn.textContent = t('saving');
  btn.className = 'btn loading';
  status.textContent = '';

  const extraRaw = $('ntExtraPatterns').value.trim();
  const extraCleanPatterns = extraRaw ? extraRaw.split('\\n').map(s => s.trim()).filter(Boolean) : [];

  try {
    const res = await auth.authFetch('/admin/name-transform', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prefix: $('ntPrefix').value || '',
        suffix: $('ntSuffix').value || '',
        promoReplacement: $('ntPromoReplace').value || '',
        extraCleanPatterns
      })
    });
    const d = await res.json();
    if (res.ok) {
      status.textContent = t('saved');
      status.className = 'status-text success';
    } else {
      status.textContent = d.error || t('saveFailed');
      status.className = 'status-text error';
    }
  } catch {
    status.textContent = t('networkError');
    status.className = 'status-text error';
  }

  btn.textContent = t('save');
  btn.className = 'btn';
  setTimeout(() => { status.textContent = ''; }, 3000);
}

// --- Cron Interval ---
async function loadCronInterval() {
  try {
    const [intervalRes, qualityRes] = await Promise.all([
      auth.authFetch('/admin/cron-interval'),
      auth.authFetch('/admin/quality-schedule'),
    ]);
    if (intervalRes.ok) {
      const d = await intervalRes.json();
      $('cronSelect').value = String((d.interval || 1440) / 60);
      $('cronTimeInput').value = d.time || '05:00';
      toggleCronTimeVisibility();
    }
    if (qualityRes.ok) {
      const d = await qualityRes.json();
      const schedule = d.schedule || d;
      qualityScheduleCache = schedule || null;
      $('qualityFollowAggregationInput').checked = !schedule || schedule.followAggregation !== false;
      $('qualityFullRepeatDaysInput').value = schedule?.fullRepeatDays || 7;
      const tzLabel = $('qualityTimezoneLabel');
      if (tzLabel) tzLabel.textContent = qualityTimezoneLabel(schedule?.timezone);
    }
  } catch {}
}

function toggleCronTimeVisibility() {
  const timeInput = $('cronTimeInput');
  if (!timeInput) return;
  const daily = Number($('cronSelect').value) === 24;
  timeInput.disabled = !daily;
  timeInput.style.opacity = daily ? '1' : '0.55';
  timeInput.title = daily ? '' : t('cronTimeDailyOnly');
}

async function saveUpdateSchedule() {
  const btn = $('cronSaveBtn');
  const status = $('cronStatus');
  btn.textContent = t('saving');
  btn.className = 'btn btn-sm loading';
  status.textContent = '';
  const followAggregation = $('qualityFollowAggregationInput').checked;

  try {
    const results = await Promise.all([
      auth.authFetch('/admin/cron-interval', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval: Number($('cronSelect').value) * 60, time: $('cronTimeInput').value || '05:00' })
      }),
      auth.authFetch('/admin/quality-schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          followAggregation: followAggregation,
          fullRepeatDays: parseInt($('qualityFullRepeatDaysInput').value) || 7,
        })
      })
    ]);
    const failed = results.find(function (res) { return !res.ok; });
    if (!failed) {
      status.textContent = t('saved');
      status.className = 'status-text success';
      loadQualityReport();
    } else {
      status.textContent = await responseError(failed, t('saveFailed'));
      status.className = 'status-text error';
    }
  } catch {
    status.textContent = t('networkError');
    status.className = 'status-text error';
  }

  btn.textContent = t('save');
  btn.className = 'btn btn-sm';
  setTimeout(() => { status.textContent = ''; }, 3000);
}

// --- Speed Test Toggle ---
async function loadSpeedTest() {
  try {
    const res = await auth.authFetch('/admin/speed-test');
    if (res.ok) {
      const d = await res.json();
      $('speedTestCheck').checked = d.enabled;
    }
  } catch {}
}

async function saveSpeedTest() {
  const status = $('speedTestStatus');
  const enabled = $('speedTestCheck').checked;
  status.textContent = '';

  try {
    const res = await auth.authFetch('/admin/speed-test', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    if (res.ok) {
      status.textContent = t('saved');
      status.className = 'status-text success';
    } else {
      const d = await res.json();
      status.textContent = d.error || t('saveFailed');
      status.className = 'status-text error';
    }
  } catch {
    status.textContent = t('networkError');
    status.className = 'status-text error';
  }

  setTimeout(() => { status.textContent = ''; }, 3000);
}

// --- Channel Probe (Node/Docker) ---
async function loadChannelProbe() {
  const box = $('channelProbeStatus');
  try {
    const res = await auth.authFetch('/admin/channel-probe/status');
    if (res.status === 404) {
      $('channelProbeSection').style.display = 'none';
      return;
    }
    if (!res.ok) {
      box.textContent = t('channelProbeCfOnly');
      return;
    }
    const d = await res.json();
    $('channelProbeCheck').checked = !!d.enabled;
    const schedule = d.schedule || {};
    $('channelProbeRepeatDaysInput').value = String(schedule.repeatDays || 1);
    $('channelProbeTimesInput').value = Array.isArray(schedule.times) && schedule.times.length
      ? schedule.times.join(', ')
      : '05:00';
    const s = d.status || {};
    const formatTime = (value) => {
      const ms = Date.parse(value || '');
      return Number.isFinite(ms) ? new Date(ms).toLocaleString() : value;
    };
    const stateLabel = { idle: t('channelProbeIdle'), running: t('channelProbeRunning'), done: t('channelProbeDone'), error: t('channelProbeError') }[s.state] || s.state || '-';
    const triggerLabel = { startup: t('channelProbeTriggerStartup'), 'post-aggregation': t('channelProbeTriggerPostAggregation'), manual: t('channelProbeTriggerManual'), cron: t('channelProbeTriggerCron'), bounded: t('channelProbeTriggerBounded') }[s.trigger] || s.trigger || '-';
    const lines = [];
    lines.push(t('channelProbeState') + ': ' + stateLabel + (d.running ? ' ⏳' : ''));
    lines.push(t('channelProbeTriggerSource') + ': ' + triggerLabel);
    if (Array.isArray(schedule.times) && schedule.times.length) {
      lines.push(t('channelProbeRepeatSummary') + ': ' + t('channelProbeEvery') + ' ' + (schedule.repeatDays || 1) + ' ' + t('channelProbeDays') + ' · ' + schedule.times.join(', '));
    }
    if (schedule.lastRunAt) lines.push(t('channelProbeLastRun') + ': ' + formatTime(schedule.lastRunAt));
    if (schedule.nextRunAt) lines.push(t('channelProbeNextRun') + ': ' + formatTime(schedule.nextRunAt));
    const mode = d.evaluationMode || s.evaluationMode || '';
    const modeLabel = { full: t('channelProbeModeFull'), incremental: t('channelProbeModeIncremental') }[mode];
    if (modeLabel) lines.push(t('channelProbeEvaluationMode') + ': ' + modeLabel);
    const publishedAt = d.publishedAt || s.publishedAt;
    const lastFullPublishedAt = d.lastFullPublishedAt || s.lastFullPublishedAt;
    const snapshotUrls = d.snapshotUrls ?? s.snapshotUrls;
    const snapshotVersion = d.snapshotVersion ?? s.snapshotVersion;
    if (publishedAt) lines.push(t('channelProbePublishedAt') + ': ' + formatTime(publishedAt));
    if (lastFullPublishedAt) lines.push(t('channelProbeLastFullPublishedAt') + ': ' + formatTime(lastFullPublishedAt));
    if (snapshotUrls !== null && snapshotUrls !== undefined) lines.push(t('channelProbeSnapshotUrls') + ': ' + snapshotUrls);
    if (snapshotVersion !== null && snapshotVersion !== undefined) lines.push(t('channelProbeSnapshotVersion') + ': ' + snapshotVersion);
    if (modeLabel) lines.push(t('channelProbePublishedInThisRun') + ': ' + (d.publishedInThisRun || s.publishedInThisRun ? t('channelProbeYes') : t('channelProbeNo')));
    const phaseLabel = { priority: t('channelProbePhasePriority'), background: t('channelProbePhaseBackground'), finalizing: t('channelProbePhaseFinalizing') }[s.phase];
    if (phaseLabel) lines.push(phaseLabel);
    if (s.totalUrls) {
      lines.push(t('channelProbeProgress') + ': ' + (s.probed || 0) + ' / ' + s.totalUrls + ' | ' + t('channelProbeCoverage') + ': ' + (s.coverage || 0) + '% | ' + t('channelProbeChannels') + ': ' + (s.totalChannels || 0));
      if (Number.isFinite(s.remaining)) lines.push(t('channelProbeRemaining') + ': ' + s.remaining);
    }
    if (s.priorityUrls || s.priorityProbed || s.backgroundProbed) {
      lines.push(t('channelProbePriority') + ': ' + (s.priorityUrls || 0) + ' | ' + t('channelProbePriorityProbed') + ': ' + (s.priorityProbed || 0) + ' | ' + t('channelProbeBackgroundProbed') + ': ' + (s.backgroundProbed || 0));
    }
    if (s.durationMs) {
      lines.push(t('channelProbeDuration') + ': ' + (s.durationMs / 1000).toFixed(1) + 's');
    }
    if (s.finishedAt) {
      lines.push(t('channelProbeFinished') + ': ' + new Date(s.finishedAt).toLocaleString());
    }
    if (s.lastProgressAt) {
      lines.push(t('channelProbeLastProgress') + ': ' + new Date(s.lastProgressAt).toLocaleString());
    }
    if (s.error) {
      lines.push('⚠️ ' + s.error);
    }
    box.innerHTML = lines.map(l => '<div>' + l.replace(/</g,'&lt;') + '</div>').join('');
  } catch {
    box.textContent = t('networkError');
  }
}

async function toggleChannelProbe() {
  const enabled = $('channelProbeCheck').checked;
  try {
    await auth.authFetch('/admin/channel-probe/toggle', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    toast(t('saved'));
    loadChannelProbe();
  } catch {
    toast(t('networkError'), 'error');
  }
}

async function saveChannelProbeSchedule() {
  const btn = $('channelProbeScheduleSaveBtn');
  const rawTimes = $('channelProbeTimesInput').value.split(/[,，\\s]+/).filter(Boolean);
  const times = rawTimes.map(function (value) {
    const match = value.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return null;
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  });
  const repeatDays = parseInt($('channelProbeRepeatDaysInput').value) || 0;
  if (rawTimes.length < 1 || rawTimes.length > 12 || times.some(function (value) { return value === null; })
    || repeatDays < 1 || repeatDays > 30) {
    toast(t('channelProbeInvalidSchedule'), 'error');
    return;
  }
  const uniqueTimes = Array.from(new Set(times)).sort();
  btn.disabled = true;
  try {
    const res = await auth.authFetch('/admin/channel-probe/schedule', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ times: uniqueTimes, repeatDays })
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      toast(d.error || t('saveFailed'), 'error');
      return;
    }
    const d = await res.json();
    const schedule = d.schedule || {};
    $('channelProbeRepeatDaysInput').value = String(schedule.repeatDays || repeatDays);
    $('channelProbeTimesInput').value = Array.isArray(schedule.times) ? schedule.times.join(', ') : uniqueTimes.join(', ');
    toast(t('saved'));
    loadChannelProbe();
  } catch {
    toast(t('networkError'), 'error');
  } finally {
    btn.disabled = false;
  }
}

async function triggerChannelProbe() {
  const btn = $('channelProbeTriggerBtn');
  btn.disabled = true;
  try {
    const res = await auth.authFetch('/admin/channel-probe/trigger', { method: 'POST' });
    const d = await res.json();
    if (res.ok) {
      toast(d.message === 'Probe queued' ? t('channelProbeQueued') : t('channelProbeStarted'));
      setTimeout(loadChannelProbe, 500);
    } else {
      toast(d.error || 'Failed', 'error');
    }
  } catch {
    toast(t('networkError'), 'error');
  } finally {
    btn.disabled = false;
  }
}

// --- Edge Proxies ---
async function loadEdgeProxies() {
  try {
    const res = await auth.authFetch('/admin/edge-proxies');
    if (res.ok) {
      const d = await res.json();
      $('edgeCfUrl').value = d.cf || '';
      $('edgeVercelUrl').value = d.vercel || '';
    }
  } catch {}
}

async function saveEdgeProxies() {
  const status = $('edgeProxiesStatus');
  try {
    const res = await auth.authFetch('/admin/edge-proxies', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cf: $('edgeCfUrl').value.trim(), vercel: $('edgeVercelUrl').value.trim() })
    });
    if (res.ok) {
      status.textContent = t('saved');
      status.className = 'status-text success';
    } else {
      status.textContent = t('saveFailed');
      status.className = 'status-text error';
    }
  } catch {
    status.textContent = t('networkError');
    status.className = 'status-text error';
  }
  setTimeout(() => { status.textContent = ''; }, 3000);
}


// --- Search Quota ---
let sqPinnedKeys = new Set();
let sqCategoryPinnedKeys = new Set();
let sqPinSelectedAt = {};
let sqBlockedKeys = new Set();
let rootSourceSelection = { selectionMode: 'simple', maxSites: -1, bucketLimits: undefined };

// 返回 { ok, value }：自定义数量为空或非法时明确失败，避免静默回退为 1。
function rootLimitValue(mode, input) {
  if (mode === 'none') return { ok: true, value: 0 };
  if (mode === 'custom') {
    const parsed = parseInt(input && input.value, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return { ok: false, value: -1 };
    return { ok: true, value: Math.floor(parsed) };
  }
  return { ok: true, value: -1 };
}

function sourceBucketAvailableCount(group, key) {
  const sites = Array.isArray(sqAllSites) ? sqAllSites : [];
  if (group === 'quality') {
    const qualityMap = qualityEntryByKey();
    return sites.reduce(function(count, site) {
      const entry = qualityMap.get(site.key);
      const grade = (entry && entry.grade) || site.qualityGrade;
      return count + (grade === key ? 1 : 0);
    }, 0);
  }
  if (group === 'type') {
    // 类型限制作用于全部最终可下发站点（含不可搜索 JAR/插件），
    // 不能使用只统计可搜索质量池的计数。
    const serverCount = sqDistributableCategoryCounts && typeof sqDistributableCategoryCounts[key] === 'number'
      ? Math.floor(sqDistributableCategoryCounts[key])
      : null;
    if (serverCount !== null && serverCount >= 0) return serverCount;
    const finalSites = sites.filter(function(site) { return site.inFinal !== false && site.blocked !== true; });
    return finalSites.reduce(function(count, site) {
      return count + (sourceCategoryOf(site) === key ? 1 : 0);
    }, 0);
  }
  return 0;
}

function refreshSourceBucketControls() {
  const rootBox = $('rootSourceBuckets');
  if (rootBox && rootBox.style.display !== 'none') renderRootSourceBuckets();
  const credentialBoxes = document.querySelectorAll('.credential-bucket-panel');
  credentialBoxes.forEach(function(panel) {
    if (panel.style.display === 'none') return;
    const controls = panel.querySelector('.credential-bucket-controls');
    const owner = panel.closest('.credential-card');
    if (!controls || !owner) return;
    const item = (credentialDistribution.authCodes || []).find(function(candidate) {
      return String(candidate.id) === String(owner.getAttribute('data-auth-id'));
    });
    if (item) renderCredentialBucketControls(controls, item);
  });
}

function renderSourceBucketControls(container, limits, onChange) {
  if (!container) return;
  container.innerHTML = '';
  const groups = [
    { name: t('sqQuality'), group: 'quality', keys: ['excellent', 'good', 'usable', 'untestable', 'transient', 'timeout'], labels: [t('sqExcellent'), t('sqGood'), t('sqUsable'), t('sqUntestable'), t('sqTransient'), t('sqTimeout')] },
    { name: t('credentialSiteTypes'), group: 'type', keys: SOURCE_CATEGORY_KEYS, labels: SOURCE_CATEGORY_KEYS.map(credentialTypeLabel) },
  ];
  groups.forEach((set) => {
    const title = document.createElement('div');
    title.className = 'form-label';
    title.textContent = set.name;
    container.appendChild(title);
    const row = document.createElement('div');
    row.className = 'credential-platform-grid';
    set.keys.forEach((key, index) => {
      const wrap = document.createElement('div');
      const label = document.createElement('label');
      label.className = 'form-label';
      const availableCount = sourceBucketAvailableCount(set.group, key);
      const labelId = 'sourceBucket_' + set.group + '_' + key + '_' + Math.random().toString(36).slice(2, 8);
      label.htmlFor = labelId;
      label.textContent = set.labels[index] + ' · ' + t('sourceBucketAvailableCount').replace('{count}', String(availableCount));
      const select = document.createElement('select');
      select.id = labelId;
      select.name = 'sourceBucket_' + set.group + '_' + key;
      select.className = 'nt-input';
      [['all', t('credentialBucketAll')], ['none', t('credentialBucketNone')], ['custom', t('credentialBucketCustom')]].forEach(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        select.appendChild(option);
      });
      const number = document.createElement('input');
      number.type = 'number';
      number.min = '1';
      number.max = String(Math.max(1, availableCount));
      number.name = 'sourceBucketAmount_' + set.group + '_' + key;
      number.className = 'nt-input';
      number.placeholder = availableCount > 0 ? ('1-' + availableCount) : t('sourceBucketNoAvailable');
      number.title = number.placeholder;
      const current = limits && limits[set.group] ? limits[set.group][key] : undefined;
      select.value = current === 0 ? 'none' : (typeof current === 'number' && current > 0 ? 'custom' : 'all');
      if (select.value === 'custom') number.value = String(current);
      if (availableCount === 0) {
        select.value = 'none';
        number.value = '';
      } else if (select.value === 'custom' && (current < 1 || current > availableCount)) {
        number.value = String(Math.min(availableCount, Math.max(1, current || 1)));
      }
      const customOption = Array.from(select.options).find(option => option.value === 'custom');
      if (customOption) customOption.disabled = availableCount === 0;
      number.disabled = select.value !== 'custom' || availableCount === 0;
      const commit = () => {
        const raw = select.value === 'custom' ? (parseInt(number.value, 10) || 1) : null;
        const value = select.value === 'none' ? 0 : (select.value === 'custom' ? Math.min(availableCount, Math.max(1, raw)) : -1);
        onChange(set.group, key, value);
        number.disabled = select.value !== 'custom' || availableCount === 0;
      };
      select.onchange = commit;
      number.oninput = commit;
      wrap.appendChild(label);
      wrap.appendChild(select);
      wrap.appendChild(number);
      row.appendChild(wrap);
    });
    container.appendChild(row);
  });
}

function renderRootSourceBuckets() {
  renderSourceBucketControls($('rootSourceBuckets'), rootSourceSelection.bucketLimits, (group, key, value) => {
    if (!rootSourceSelection.bucketLimits) rootSourceSelection.bucketLimits = {};
    if (!rootSourceSelection.bucketLimits[group]) rootSourceSelection.bucketLimits[group] = {};
    rootSourceSelection.bucketLimits[group][key] = value;
  });
}

let rootSourcePolicyExpanded = false;
const credentialDetailsExpanded = new Set();

function rootSourcePolicySummary() {
  if (rootSourceSelection.selectionMode === 'category') {
    const quality = rootSourceSelection.bucketLimits && rootSourceSelection.bucketLimits.quality || {};
    const type = rootSourceSelection.bucketLimits && rootSourceSelection.bucketLimits.type || {};
    const selected = [...Object.values(quality), ...Object.values(type)].filter((value) => value !== -1 && value !== undefined).length;
    return t('sourceSelectionCategory') + ' · ' + t('credentialBucketLimits') + ' ' + selected;
  }
  const label = rootSourceSelection.maxSites === -1
    ? t('credentialBucketAll')
    : (rootSourceSelection.maxSites === 0 ? t('credentialBucketNone') : t('credentialBucketCustom') + ' ' + rootSourceSelection.maxSites);
  return t('sourceSelectionSimple') + ' · ' + t('rootSourceCount') + ' ' + label;
}

function refreshRootSourcePolicySummary() {
  const summary = $('rootSourceSelectionSummary');
  if (summary) summary.textContent = rootSourcePolicySummary();
}

function toggleRootSourcePolicyDetails() {
  const details = $('rootSourceSelectionDetails');
  const toggle = $('rootSourceSelectionToggle');
  if (!details || !toggle) return;
  rootSourcePolicyExpanded = !rootSourcePolicyExpanded;
  details.classList.toggle('open', rootSourcePolicyExpanded);
  toggle.setAttribute('aria-expanded', rootSourcePolicyExpanded ? 'true' : 'false');
  toggle.textContent = rootSourcePolicyExpanded ? t('hideSourceSettings') : t('showSourceSettings');
}

function toggleRootSourceSelection() {
  const mode = $('rootSourceSelectionModeInput'); rootSourceSelection.selectionMode = mode ? mode.value : 'simple';
  const count = $('rootSourceCountModeInput'); const countInput = $('rootSourceCountInput'); const category = rootSourceSelection.selectionMode === 'category';
  if (count) count.style.display = category ? 'none' : ''; if (countInput) countInput.style.display = category ? 'none' : '';
  const box = $('rootSourceBuckets'); if (box) box.style.display = category ? '' : 'none'; if (category) renderRootSourceBuckets();
  refreshRootSourcePolicySummary();
  renderSearchSources();
}

function syncRootSourceCountInput() {
  const select = $('rootSourceCountModeInput'); const input = $('rootSourceCountInput');
  if (!select || select.value !== 'custom') return;
  const parsed = input ? parseInt(input.value, 10) : NaN;
  // 仅在已有有效数字时同步，允许用户清空后重新输入，避免中间态被改写为 1。
  if (Number.isFinite(parsed) && parsed >= 1) rootSourceSelection.maxSites = Math.floor(parsed);
  refreshRootSourcePolicySummary();
}

function toggleRootSourceCount() {
  const select = $('rootSourceCountModeInput'); const input = $('rootSourceCountInput'); if (!select) return;
  if (input) { input.disabled = select.value !== 'custom'; input.style.display = select.value === 'custom' ? '' : 'none'; }
  const parsed = rootLimitValue(select.value, input);
  // 仅当输入有效时才更新模型，避免用户清空输入时把数量静默改成 1。
  if (parsed.ok) rootSourceSelection.maxSites = parsed.value;
  refreshRootSourcePolicySummary();
}

async function loadSearchQuota() {
  try {
    const res = await auth.authFetch('/admin/search-quota');
    if (!res.ok) return;
    const d = await res.json();
    // 保留实际值再原样回传，避免后台只改其他字段时把快速搜索上限重置。
    $('maxQuickSearchInput').value = d.maxQuickSearch ?? 0;
    $('maxStartupQuickSearchInput').value = d.maxStartupQuickSearch ?? 0;
    $('startupSiteLimitInput').value = d.startupSiteLimit ?? 0;
    $('maxParsesInput').value = d.maxParses ?? 0;
    rootSourceSelection = { selectionMode: d.selectionMode === 'category' ? 'category' : 'simple', maxSites: typeof d.maxSites === 'number' ? d.maxSites : -1, bucketLimits: d.bucketLimits };
    $('rootSourceSelectionModeInput').value = rootSourceSelection.selectionMode;
    const rootCount = $('rootSourceCountModeInput'); const rootCountInput = $('rootSourceCountInput');
    if (rootCount) rootCount.value = rootSourceSelection.maxSites === 0 ? 'none' : (rootSourceSelection.maxSites > 0 ? 'custom' : 'all');
    if (rootCountInput && rootSourceSelection.maxSites > 0) rootCountInput.value = String(rootSourceSelection.maxSites);
    toggleRootSourceCount(); toggleRootSourceSelection(); refreshRootSourcePolicySummary();
    $('autoSearchLimitInput').checked = false;
    $('sortSearchBySpeedInput').checked = true;
    $('leanStartupInput').checked = true;
    $('startupModeInput').value = 'lean';
    $('pruneDeadParsesInput').checked = true;
    sqPinnedKeys = new Set(d.pinnedKeys || []);
    sqCategoryPinnedKeys = new Set(d.categoryPinnedKeys || []);
    sqPinSelectedAt = d.pinSelectedAt && typeof d.pinSelectedAt === 'object' ? d.pinSelectedAt : {};
    sqBlockedKeys = new Set(d.blockedKeys || []);
    loadSearchQuotaReport();
  } catch {}
}
async function saveSearchQuota(scope) {
  const status = $(scope === 'root' ? 'rootSourceSelectionStatus' : 'searchQuotaStatus');
  status.textContent = '';
  if (rootSourceSelection.selectionMode === 'simple') {
    const rootCount = $('rootSourceCountModeInput'); const rootCountInput = $('rootSourceCountInput');
    if (rootCount) {
      const parsed = rootLimitValue(rootCount.value, rootCountInput);
      if (!parsed.ok) {
        status.textContent = t('rootSourceCountInvalid');
        status.className = 'status-text error';
        setTimeout(() => { status.textContent = ''; }, 3000);
        return;
      }
      rootSourceSelection.maxSites = parsed.value;
    }
  }
  if (rootSourceSelection.selectionMode === 'category') {
    rootSourceSelection.bucketLimits = normalizeClientBucketLimitsForAvailable(rootSourceSelection.bucketLimits);
  }
  const data = {
   maxQuickSearch: parseInt($('maxQuickSearchInput').value) || 0,
    maxStartupQuickSearch: parseInt($('maxStartupQuickSearchInput').value) || 0,
    startupSiteLimit: parseInt($('startupSiteLimitInput').value) || 0,
    maxParses: parseInt($('maxParsesInput').value) || 0,
    autoLimit: false,
    sortBySpeed: true,
    leanStartup: true,
    startupMode: 'lean',
    pruneDeadParses: true,
    pinnedKeys: [...sqPinnedKeys],
    categoryPinnedKeys: [...sqCategoryPinnedKeys],
    pinSelectedAt: sqPinSelectedAt,
    blockedKeys: [...sqBlockedKeys],
    selectionMode: rootSourceSelection.selectionMode,
    maxSites: rootSourceSelection.selectionMode === 'simple' ? rootSourceSelection.maxSites : -1,
    bucketLimits: rootSourceSelection.selectionMode === 'category' ? rootSourceSelection.bucketLimits : undefined,
  };
  try {
    const res = await auth.authFetch('/admin/search-quota', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (res.ok) {
      status.textContent = t('saved');
      status.className = 'status-text success';
    } else {
      status.textContent = t('saveFailed');
      status.className = 'status-text error';
    }
  } catch {
    status.textContent = t('networkError');
    status.className = 'status-text error';
  }
  setTimeout(() => { status.textContent = ''; }, 3000);
}

async function loadSearchQuotaReport() {
  try {
    const res = await auth.authFetch('/admin/search-quota/report');
    if (!res.ok) return;
    const d = await res.json();
    if (d.searchable == null) return;

    // 显示 Search 页签
    $('tabSearchQuota').style.display = '';
    const moreText = function(count, label) { return count > 0 ? '（' + count + label + '）' : ''; };
    $('sqSelectedInfo').textContent = '总源 ' + d.totalSites + ' → 排除 JS 地址源 ' + d.jsExcluded + ' → 可搜索源 ' + d.searchable + moreText(d.truncated, ' 个已截断') + (typeof d.quickSearchable === 'number' ? '；快速搜索 ' + d.quickSearchable + moreText(d.quickTruncated, ' 个受限') : '') + (d.pinnedCount > 0 ? '；置顶 ' + d.pinnedCount : '') + (d.leanRemoved > 0 ? '；' + d.leanRemoved + ' 个' + t('sqLeanRemoved') : '') + (typeof d.parseRemoved === 'number' && d.parseRemoved > 0 ? '；剔除失效解析器 ' + d.parseRemoved : '') + (typeof d.parseKept === 'number' ? '；最终保留解析器 ' + d.parseKept + moreText(d.parseTruncated, ' 个受限') : '') + (d.speedParsed || d.speedSorted ? '；已按速度排序' : '');
    $('badgeSearchQuota').textContent = d.searchable;

    const q = d.qualityGrades;
    if (q) {
      const untestableCount = q.untestable && typeof q.untestable.count === 'number' ? q.untestable.count : 0;
      const transientCount = q.transient && typeof q.transient.count === 'number' ? q.transient.count : 0;
      const serverVerified = typeof d.qualityPoolServerVerified === 'number'
        ? d.qualityPoolServerVerified
        : (typeof q.serverVerifiedTotal === 'number' ? q.serverVerifiedTotal : q.excellent.count + q.good.count + q.usable.count);
      const clientFallback = typeof d.qualityPoolClientFallback === 'number'
        ? d.qualityPoolClientFallback
        : (typeof q.clientFallbackTotal === 'number' ? q.clientFallbackTotal : untestableCount);
      const qualityPoolCount = typeof d.qualityPoolCount === 'number' ? d.qualityPoolCount : q.poolTotal;
      const distributablePoolCount = typeof d.distributablePoolCount === 'number' ? d.distributablePoolCount : null;
      const blockedPoolCount = typeof d.blockedPoolCount === 'number' ? d.blockedPoolCount : null;
      const servableText = distributablePoolCount === null
        ? ''
        : ' / ' + t('sqStatsDistributable') + ': ' + distributablePoolCount + (blockedPoolCount ? ' (' + t('sqStatsBlocked') + ' ' + blockedPoolCount + ')' : '');
      const qualityText = t('sqStatsQuality') + ': ' + t('sqExcellent') + ' ' + q.excellent.count + ' (' + q.excellent.cumulative + ') / ' + t('sqGood') + ' ' + q.good.count + ' (' + q.good.cumulative + ') / ' + t('sqUsable') + ' ' + q.usable.count + ' (' + q.usable.cumulative + ') / ' + t('sqUntestable') + ' ' + untestableCount + ' (' + q.untestable.cumulative + ') / ' + t('sqTransient') + ' ' + transientCount + ' (' + (q.transient ? q.transient.cumulative : 0) + ') / ' + t('sqTimeout') + ' ' + q.timeout.count + ' (' + q.timeout.cumulative + ') / ' + t('sqUnusable') + ' ' + q.unusable.count + ' · ' + t('sqStatsPool') + ': ' + qualityPoolCount + ' (' + t('sqStatsServerVerified') + ' ' + serverVerified + ', ' + t('sqStatsClientFallback') + ' ' + clientFallback + ')' + servableText;
      $('sqQualityGrades').textContent = qualityText;
      const stats = $('searchQuotaStats');
      if (stats) {
        const quickCount = typeof d.quickSearchable === 'number' ? d.quickSearchable : 0;
        const quickLimit = typeof d.maxQuickSearch === 'number' && d.maxQuickSearch > 0 ? ' (' + t('sqStatsQuickLimit') + ' ' + d.maxQuickSearch + ')' : '';
        const parserText = typeof d.parseKept === 'number'
          ? t('sqStatsParsers') + ': ' + t('sqStatsKept') + ' ' + d.parseKept + (typeof d.parseProbed === 'number' ? ', ' + t('sqStatsProbed') + ' ' + d.parseProbed : '') + (typeof d.parseRemoved === 'number' && d.parseRemoved > 0 ? ', ' + t('sqStatsRemoved') + ' ' + d.parseRemoved : '') + (typeof d.parseLimit === 'number' && d.parseLimit > 0 ? ', ' + t('sqStatsLimit') + ' ' + d.parseLimit : ', ' + t('sqStatsUnlimited'))
          : t('sqStatsParsers') + ': ' + t('sqStatsNoData');
        stats.textContent = t('sqStatsCurrent') + ': ' + t('sqStatsSearchable') + ' ' + d.searchable + ' · ' + t('sqStatsPool') + ' ' + qualityPoolCount + ' (' + t('sqStatsServerVerified') + ' ' + serverVerified + ', ' + t('sqStatsClientFallback') + ' ' + clientFallback + ')' + servableText + ' · ' + t('sqStatsQuick') + ' ' + quickCount + quickLimit + '. ' + parserText + '. ' + t('sqStatsQuality') + ': ' + t('sqExcellent') + ' ' + q.excellent.count + ', ' + t('sqGood') + ' ' + q.good.count + ', ' + t('sqUsable') + ' ' + q.usable.count + ', ' + t('sqUntestable') + ' ' + untestableCount + ', ' + t('sqTransient') + ' ' + transientCount + ', ' + t('sqTimeout') + ' ' + q.timeout.count + ', ' + t('sqUnusable') + ' ' + q.unusable.count + '.';
      }
    } else {
      $('sqQualityGrades').textContent = '';
      const stats = $('searchQuotaStats');
      if (stats) stats.textContent = t('sqStatsNoData');
    }

    // 加载站点列表
    const cfgRes = await auth.authFetch('/admin/config-data');
    if (!cfgRes.ok) return;
    const cfg = await cfgRes.json();
    const allSites = Array.isArray(cfg.sites) ? cfg.sites : [];
    rememberCredentialSiteTypes(allSites, [...credentialSiteTypes]);
    const rawQualityPoolKeys = cfg.searchQuality && Array.isArray(cfg.searchQuality.qualityPoolKeys)
      ? cfg.searchQuality.qualityPoolKeys
      : [];
    const serverSearchableCounts = cfg.searchQuality && cfg.searchQuality.searchableCategoryCounts
      ? cfg.searchQuality.searchableCategoryCounts
      : {};
    const serverQualityPoolCounts = cfg.searchQuality && cfg.searchQuality.qualityPoolCategoryCounts
      ? cfg.searchQuality.qualityPoolCategoryCounts
      : {};
    const serverDistributablePoolCounts = cfg.searchQuality && cfg.searchQuality.distributablePoolCategoryCounts
      ? cfg.searchQuality.distributablePoolCategoryCounts
      : {};
    const serverDistributableCounts = cfg.searchQuality && cfg.searchQuality.distributableCategoryCounts
      ? cfg.searchQuality.distributableCategoryCounts
      : {};
    // qualityPoolKeys 是质量池成员全集（可能含黑名单）；可下发列表另用
    // distributablePoolKeys，避免把“池成员”和“实际可选”混成一个数字。
    const qualityPoolKeys = new Set(rawQualityPoolKeys);
    sqQualityOrder = rawQualityPoolKeys.slice();
    sqBlockedSites = allSites.filter(s => s.searchable === 1 && s.blocked === true);
    // sqAllSites 保留完整质量池成员（含已屏蔽），用于列表、排序和池总数；
    // 实际可下发数量由 distributablePoolKeys 单独决定，不能用黑名单后集合冒充池。
    sqAllSites = allSites.filter(s => s.searchable === 1 && s.inQualityPool === true && qualityPoolKeys.has(s.key));
    sqExcludedSites = allSites.filter(s => s.searchable === 1 && s.blocked !== true && !qualityPoolKeys.has(s.key));
    sqQualityPoolCount = sqAllSites.length;
    sqCategoryCounts = serverSearchableCounts;
    sqQualityPoolCategoryCounts = typeof serverQualityPoolCounts === 'object' && serverQualityPoolCounts !== null
      ? serverQualityPoolCounts
      : countSearchCategories(allSites.filter(function(site) { return site.inQualityPool === true; }));
    sqDistributablePoolCategoryCounts = typeof serverDistributablePoolCounts === 'object' && serverDistributablePoolCounts !== null
      ? serverDistributablePoolCounts
      : countSearchCategories(sqAllSites);
    sqDistributableCategoryCounts = typeof serverDistributableCounts === 'object' && serverDistributableCounts !== null
      ? serverDistributableCounts
      : countSearchCategories(allSites.filter(function(site) { return site.inFinal === true && site.blocked !== true; }));
    renderSearchSources();
    refreshSourceBucketControls();
  } catch {}
}

// --- Search Quality Grading ---
function fmtLocalTime(iso, timezone) {
  if (!iso) return t('qualityNever');
  const d = new Date(iso);
  if (!isFinite(d.getTime())) return t('qualityNever');
  const tz = timezone || qualityScheduleCache?.timezone || 'Asia/Shanghai';
  try {
    return d.toLocaleString(getLang() === 'zh' ? 'zh-CN' : 'en-US', { timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false });
  } catch {
    return d.toLocaleString(getLang() === 'zh' ? 'zh-CN' : 'en-US', { timeZone: 'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false });
  }
}

function qualityStateLabel(state) {
  if (state === 'running') return t('qualityStateRunning');
  if (state === 'done') return t('qualityStateDone');
  if (state === 'error') return t('qualityStateError');
  return t('qualityStateIdle');
}

let qualityScheduleCache = null;
let qualityReportCache = null;
let qualityPollTimer = null;

function qualityModeLabel(mode) {
  return mode === 'full' ? t('qualityModeFull') : t('qualityModePool');
}

function setQualityButtonsRunning(running) {
  const candidateBtn = $('qualityRunCandidateBtn');
  const fullBtn = $('qualityRunFullBtn');
  if (candidateBtn) candidateBtn.disabled = !!running;
  if (fullBtn) fullBtn.disabled = !!running;
}

async function loadQualityReport() {
  try {
    const res = await auth.authFetch('/admin/quality-report');
    if (!res.ok) return;
    const d = await res.json();
    qualityReportCache = d;
    qualityScheduleCache = d.schedule || null;
    renderQualitySchedule(d.schedule);
    renderQualityStats(d);
    if (sqAllSites.length > 0) renderSearchSources();
    refreshSourceBucketControls();
    if (d.status && d.status.state === 'running') startQualityPolling();
    else setQualityButtonsRunning(false);
  } catch {}
}

function startQualityPolling() {
  if (qualityPollTimer) return;
  setQualityButtonsRunning(true);

  const poll = async function () {
    qualityPollTimer = null;
    try {
      const res = await auth.authFetch('/admin/quality-status');
      if (!res.ok) {
        setQualityButtonsRunning(false);
        return;
      }
      const d = await res.json();
      const prev = qualityReportCache || {};
      qualityReportCache = Object.assign({}, prev, {
        snapshot: d.snapshot,
        schedule: d.schedule,
        status: d.status,
      });
      qualityScheduleCache = d.schedule || qualityScheduleCache;
      renderQualitySchedule(d.schedule);
      renderQualityStats(qualityReportCache);
      renderSearchSources();
      refreshSourceBucketControls();

      if (d.status && d.status.state === 'running') {
        qualityPollTimer = setTimeout(poll, 2000);
        return;
      }

      setQualityButtonsRunning(false);
      const status = $('cronStatus');
      if (status && d.status && d.status.state === 'done') {
        status.textContent = t('qualityStateDone') + (d.status.mode ? ' · ' + qualityModeLabel(d.status.mode) : '');
        status.className = 'status-text success';
      } else if (status && d.status && d.status.state === 'error') {
        status.textContent = t('qualityStateError') + (d.status.error ? ': ' + d.status.error : '');
        status.className = 'status-text error';
      }
      loadSearchQuotaReport();
    } catch {
      qualityPollTimer = setTimeout(poll, 5000);
    }
  };

  poll();
}

function refreshQualityReport() {
  const el = $('cronStatus');
  loadQualityReport().then(function () {
    if (el) { el.textContent = t('qualityReportRefreshed'); el.className = 'status-text success'; setTimeout(function(){ el.textContent = ''; }, 3000); }
  });
}

function qualityTimezoneLabel(timezone) {
  const tz = timezone || 'Asia/Shanghai';
  if (tz === 'Asia/Shanghai') return getLang() === 'zh' ? '时区：北京时间（UTC+8）' : 'Timezone: Beijing time (UTC+8)';
  return getLang() === 'zh' ? ('时区：' + tz) : ('Timezone: ' + tz);
}

function renderQualitySchedule(schedule) {
  if (!schedule) return;
  qualityScheduleCache = schedule;
  if ($('qualityFollowAggregationInput')) $('qualityFollowAggregationInput').checked = schedule.followAggregation !== false;
  if ($('qualityFullRepeatDaysInput')) $('qualityFullRepeatDaysInput').value = schedule.fullRepeatDays || 7;
  const tzLabel = $('qualityTimezoneLabel');
  if (tzLabel) tzLabel.textContent = qualityTimezoneLabel(schedule.timezone);
}

function applyRecommendedQuota() {
  const d = qualityReportCache;
  if (!d) return;
 const maxParses = d.recommendedMaxParses ?? d.snapshot?.recommendedMaxParses ?? 3;
 const parseInput = $('maxParsesInput');
 if (parseInput) parseInput.value = String(maxParses);
  const status = $('cronStatus');
  if (status) {
    status.textContent = t('qualityRecommendedApplied');
    status.className = 'status-text success';
    setTimeout(function () { status.textContent = ''; }, 5000);
  }
}

async function runQualityNow(mode) {
  mode = mode === 'full' ? 'full' : 'candidate';
  const status = $('cronStatus');
  setQualityButtonsRunning(true);
  if (status) {
    status.textContent = mode === 'full' ? t('qualityRunFullStarted') : t('qualityRunPoolStarted');
    status.className = 'status-text success';
  }
  try {
    const res = await auth.authFetch('/admin/quality/run?mode=' + encodeURIComponent(mode), { method: 'POST' });
    if (res.ok) {
      const d = await res.json();
      if (status) {
        status.textContent = d.alreadyRunning
          ? t('qualityAlreadyRunning')
          : (mode === 'full' ? t('qualityRunFullStarted') : t('qualityRunPoolStarted'));
        status.className = 'status-text success';
      }
      const prev = qualityReportCache || {};
      qualityReportCache = Object.assign({}, prev, {
        status: d.status || { state: 'running', mode: mode },
      });
      renderQualityStats(qualityReportCache);
      startQualityPolling();
      return;
    }
    if (status) { status.textContent = t('saveFailed'); status.className = 'status-text error'; }
  } catch {
    if (status) { status.textContent = t('networkError'); status.className = 'status-text error'; }
  }
  setQualityButtonsRunning(false);
}

function renderQualityStats(d) {
  const box = $('qualityDynamicStats');
  if (!box) return;
  const snap = d.snapshot;
  const sched = d.schedule;
  const st = d.status || { state: 'idle' };
  const running = st.state === 'running';
  setQualityButtonsRunning(running);
  let html = '';
  const stateColor = running ? 'var(--accent)' : (st.state === 'error' ? 'var(--red)' : 'var(--text-secondary)');
  html += '<div>' + t('qualityStatusLabel') + ': <span style="color:' + stateColor + '">' + qualityStateLabel(st.state) + '</span>';
  if (st.mode) html += ' · ' + t('qualityStatusMode') + ': ' + qualityModeLabel(st.mode);
  if (running && typeof st.cursor === 'number' && typeof st.total === 'number' && st.total > 0) {
    const pct = Math.min(100, Math.round((st.cursor / st.total) * 100));
    html += ' · ' + st.cursor + ' / ' + st.total + ' (' + pct + '%)';
  }
  if (st.error) html += ' · ' + escHtml(st.error);
  html += '</div>';
  if (sched) {
    html += '<div>' + t('qualityLastRun') + ': ' + fmtLocalTime(sched.lastRunAt, sched.timezone) + ' · ' + t('qualityNextRun') + ': ' + fmtLocalTime(sched.nextRunAt, sched.timezone) + (sched.enabled === false ? ' · ' + t('qualityStateIdle') : '') + '</div>';
    html += '<div>' + t('qualityLastRun') + ' (' + t('qualityModeFull') + '): ' + fmtLocalTime(sched.lastFullRunAt, sched.timezone) + ' · ' + t('qualityNextFullRun') + ': ' + fmtLocalTime(sched.nextFullRunAt, sched.timezone) + '</div>';
  }
  const actual = d.actual || {};
  const countText = function (value) { return typeof value === 'number' && isFinite(value) ? String(value) : '-'; };
  const parserLimitText = typeof actual.parserLimit === 'number' && actual.parserLimit > 0
    ? String(actual.parserLimit)
    : t('sqStatsUnlimited');
  html += '<div><strong>' + t('qualityActualCounts') + '</strong>: ' + t('sqStatsAssessed') + ' ' + countText(actual.assessedSourceCount)
    + ' · ' + t('sqStatsPool') + ' ' + countText(actual.qualityPoolCount)
    + ' (' + t('sqStatsServerVerified') + ' ' + countText(actual.serverVerifiedPool) + ', ' + t('sqStatsClientFallback') + ' ' + countText(actual.clientFallbackPool) + ')'
    + ' · ' + t('sqStatsDistributable') + ' ' + countText(actual.distributablePoolCount)
    + ' (' + t('sqStatsBlocked') + ' ' + countText(actual.blockedPoolCount) + ')'
    + ' · ' + t('sqStatsParsers') + ' ' + t('sqStatsKept') + ' ' + countText(actual.parsers) + ' (' + t('sqStatsLimit') + ' ' + parserLimitText + ')</div>';

  if (!snap || !snap.grades) {
    html += '<div>' + t('qualityNoSnapshot') + '</div>';
    box.innerHTML = html;
    return;
  }
  const g = snap.grades;
  const bucket = function (name) { return g[name] || { count: 0, cumulative: 0 }; };
  const ex = bucket('excellent');
  const good = bucket('good');
  const usable = bucket('usable');
  const transient = bucket('transient');
  const timeout = bucket('timeout');
  const unusable = bucket('unusable');
  const th = snap.thresholds || { excellentMaxMs: 1000, goodMaxMs: 3000, usableMaxMs: 6000 };
  html += '<div style="margin-top:4px"><strong>' + t('qualityGradesTitle') + '</strong></div>';
  const untestable = g.untestable || { count: 0, cumulative: 0 }; html += '<div>' + t('sqExcellent') + ': ' + ex.count + ' (<= ' + th.excellentMaxMs + 'ms, ' + t('sqCumulative') + ' ' + ex.cumulative + ') · ' + t('sqGood') + ': ' + good.count + ' (' + th.excellentMaxMs + '-' + th.goodMaxMs + 'ms, ' + t('sqCumulative') + ' ' + good.cumulative + ') · ' + t('sqUsable') + ': ' + usable.count + ' (' + th.goodMaxMs + '-' + (th.usableMaxMs || 6000) + 'ms, ' + t('sqCumulative') + ' ' + usable.cumulative + ') · ' + t('sqUntestable') + ': ' + untestable.count + ' (' + t('sqCumulative') + ' ' + untestable.cumulative + ') · ' + t('sqTransient') + ': ' + transient.count + ' (' + t('sqCumulative') + ' ' + transient.cumulative + ') · ' + t('sqTimeout') + ': ' + timeout.count + ' (' + t('sqCumulative') + ' ' + timeout.cumulative + ') · ' + t('sqUnusable') + ': ' + unusable.count + '</div>';
  const coverage = snap.coverage || {};
  const testable = typeof coverage.testable === 'number' ? coverage.testable : 0;
  const probed = typeof coverage.probed === 'number' ? coverage.probed : 0;
  const coveragePct = testable > 0 ? Math.min(100, Math.round((probed / testable) * 100)) : 0;
  html += '<div>' + t('qualityCoverage') + ': ' + coveragePct + '% · ' + t('qualityTestable') + ' ' + countText(coverage.testable) + ' · ' + t('qualityProbed') + ' ' + countText(coverage.probed) + ' · ' + t('qualityNotProbed') + ' ' + countText(coverage.notProbed) + ' · ' + t('qualityUntestable') + ' ' + countText(coverage.untestable) + '</div>';
  html += '<div>' + t('sqPoolTotal') + ': ' + countText(actual.qualityPoolCount) + ' · ' + t('sqStatsDistributable') + ': ' + countText(actual.distributablePoolCount) + ' (' + t('sqStatsBlocked') + ' ' + countText(actual.blockedPoolCount) + ') · ' + t('sqQuality') + ' ' + snap.graded + '/' + snap.total + ' · ' + fmtLocalTime(snap.updatedAt, sched?.timezone) + '</div>';
 const recParse = d.recommendedMaxParses ?? snap.recommendedMaxParses ?? 3;
  html += '<div>' + t('qualityRecommended') + ': ' + t('qualityRecParses') + ' ' + recParse + '</div>';
  html += '<div style="margin-top:2px">' + t('qualityTimesHint') + '</div>';
  box.innerHTML = html;
}

let sqAllSites = [];
let sqQualityOrder = [];
let sqExcludedSites = [];
let sqBlockedSites = [];
let sqQualityPoolCount = 0;
let sqCategoryCounts = {};
let sqQualityPoolCategoryCounts = {};
let sqDistributablePoolCategoryCounts = {};
let sqDistributableCategoryCounts = {};
let sqSearchRenderPending = false;
let sqLastRenderedHtml = '';
const sqScrollPositions = {};

function captureSearchTableScroll() {
  document.querySelectorAll('.sq-table-wrap[data-sq-scroll]').forEach(function(el) {
    const key = el.getAttribute('data-sq-scroll');
    if (key) sqScrollPositions[key] = { top: el.scrollTop, left: el.scrollLeft };
  });
}

function restoreSearchTableScroll() {
  document.querySelectorAll('.sq-table-wrap[data-sq-scroll]').forEach(function(el) {
    const pos = sqScrollPositions[el.getAttribute('data-sq-scroll')];
    if (pos) {
      el.scrollTop = pos.top;
      el.scrollLeft = pos.left;
    }
  });
}

function bindSearchTableScroll() {
  document.querySelectorAll('.sq-table-wrap[data-sq-scroll]').forEach(function(el) {
    if (el.dataset.sqScrollBound === '1') return;
    el.dataset.sqScrollBound = '1';
    let scrollingTimer = null;
    const markScrolling = function() {
      sqSearchRenderPending = true;
      if (scrollingTimer) clearTimeout(scrollingTimer);
      scrollingTimer = setTimeout(function() {
        scrollingTimer = null;
        sqSearchRenderPending = false;
        renderSearchSources();
      }, 180);
    };
    el.addEventListener('scroll', markScrolling, { passive: true });
    el.addEventListener('pointerdown', function() { sqSearchRenderPending = true; }, { passive: true });
    el.addEventListener('pointerup', function() {
      setTimeout(function() {
        sqSearchRenderPending = false;
        renderSearchSources();
      }, 180);
    }, { passive: true });
    el.addEventListener('pointercancel', function() {
      sqSearchRenderPending = false;
      renderSearchSources();
    }, { passive: true });
  });
}

function qualityEntryByKey() {
  const map = new Map();
  const snap = qualityReportCache && qualityReportCache.snapshot ? qualityReportCache.snapshot : null;
  if (!snap || !Array.isArray(snap.entries)) return map;
  for (const entry of snap.entries) {
    if (entry && typeof entry.key === 'string') map.set(entry.key, entry);
  }
  return map;
}

function qualityGradeLabel(grade) {
  if (grade === 'excellent') return t('sqExcellent');
  if (grade === 'good') return t('sqGood');
  if (grade === 'usable') return t('sqUsable');
  if (grade === 'untestable') return t('sqUntestable');
  if (grade === 'transient') return t('sqTransient');
  if (grade === 'timeout') return t('sqTimeout');
  if (grade === 'unusable') return t('sqUnusable');
  return '-';
}

function qualityReasonLabel(reason) {
  if (reason === 'blocked') return t('sqReasonBlocked');
  if (reason === 'js-url-excluded') return t('sqReasonJsUrlExcluded');
  if (reason === 'transient') return t('sqReasonTransient');
  if (reason === 'timeout') return t('sqReasonTimeout');
  if (reason === 'unusable') return t('sqReasonUnusable');
  if (reason === 'not-in-final') return t('sqReasonNotInFinal');
  if (reason === 'not-searchable') return t('sqReasonNotSearchable');
  if (reason === 'not-in-quality-pool') return t('sqReasonNotInPool');
  return t('sqReasonOutsideQualityPool');
}

function qualityGradeColor(grade) {
  if (grade === 'excellent') return 'var(--green)';
  if (grade === 'good') return 'var(--primary)';
  if (grade === 'usable') return 'var(--accent)';
  if (grade === 'untestable') return 'var(--text-secondary)';
  if (grade === 'transient' || grade === 'timeout') return 'var(--yellow)';
  if (grade === 'unusable') return 'var(--red)';
  return 'var(--text-secondary)';
}

function qualitySpeedLabel(entry) {
  if (!entry) return '-';
  if (typeof entry.speedMs === 'number' && isFinite(entry.speedMs)) return entry.speedMs + 'ms';
  return '-';
}

function qualityScoreLabel(entry) {
  if (!entry) return '-';
  if (typeof entry.qualityScore === 'number' && isFinite(entry.qualityScore)) return String(Math.round(entry.qualityScore));
  const base = { excellent: 900, good: 760, usable: 600, untestable: 420, transient: 120, timeout: 80, unusable: 0 }[entry.grade];
  return typeof base === 'number' ? String(base) : '-';
}

function qualityConfidenceLabel(entry) {
  if (!entry || typeof entry.qualityConfidence !== 'number' || !isFinite(entry.qualityConfidence)) return '-';
  return Math.round(Math.max(0, Math.min(1, entry.qualityConfidence)) * 100) + '%';
}

function qualityRankingMaps(sites, qualityMap) {
  const global = new Map();
  const category = new Map();
  const poolRank = new Map((sqQualityOrder || []).map(function(key, index) { return [key, index]; }));
  const fallbackCompare = function(a, b) {
    const as = Number(qualityScoreLabel(qualityMap.get(a.key)));
    const bs = Number(qualityScoreLabel(qualityMap.get(b.key)));
    if (Number.isFinite(as) && Number.isFinite(bs) && as !== bs) return bs - as;
    return String(a.key).localeCompare(String(b.key));
  };
  const ordered = (sites || []).slice().sort(function(a, b) {
    const ar = poolRank.get(a.key);
    const br = poolRank.get(b.key);
    if (ar !== undefined || br !== undefined) {
      if (ar === undefined) return 1;
      if (br === undefined) return -1;
      if (ar !== br) return ar - br;
    }
    return fallbackCompare(a, b);
  });
  ordered.forEach(function(site, index) { global.set(site.key, index + 1); });
  const buckets = {};
  ordered.forEach(function(site) {
    const key = sourceCategoryOf(site);
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(site);
  });
  Object.keys(buckets).forEach(function(key) {
    buckets[key].forEach(function(site, index) { category.set(site.key, index + 1); });
  });
  return { global: global, category: category };
}

function sourceCategoryOf(site) {
  if (!site) return 'other';
  if (SOURCE_CATEGORY_KEYS.includes(site.sourceCategory)) return site.sourceCategory;
  const api = String(site.api || '');
  const jarText = String(site.jar || '');
  const extText = typeof site.ext === 'string' ? site.ext : '';
  const remoteJarOrExt = jarText.startsWith('http://') || jarText.startsWith('https://')
    || extText.startsWith('http://') || extText.startsWith('https://');
  if (site.type === 3 && (api.startsWith('http://') || api.startsWith('https://'))) return 'js';
  if (site.type === 3) return 'jar';
  if (site.type === 0) return 'xml';
  if (site.type === 1) return 'json';
  if (site.type === 4) return 'remote';
  if (remoteJarOrExt) return 'jar';
  return 'other';
}

function countSearchCategories(items) {
  const counts = { xml: 0, json: 0, jar: 0, js: 0, remote: 0, other: 0 };
  (items || []).forEach((site) => {
    const category = sourceCategoryOf(site);
    counts[category] = (counts[category] || 0) + 1;
  });
  return counts;
}

function isUnavailableSearchSite(site, entry) {
  return site && (
    site.unavailable === true
    || (entry && entry.grade === 'unusable')
  );
}

function searchSiteGradeRank(site, entry) {
  const grade = entry ? entry.grade : null;
  if (grade === 'excellent') return 0;
  if (grade === 'good') return 1;
  if (grade === 'usable') return 2;
  if (grade === 'untestable') return 3;
  if (grade === 'transient') return 4;
  if (grade === 'timeout') return 5;
  if (grade === 'unusable') return 6;
  return 3;
}

function compareSearchSites(a, b, qualityMap) {
  const aEntry = qualityMap.get(a.key);
  const bEntry = qualityMap.get(b.key);
  const aScore = Number(qualityScoreLabel(aEntry));
  const bScore = Number(qualityScoreLabel(bEntry));
  if (Number.isFinite(aScore) && Number.isFinite(bScore) && aScore !== bScore) return bScore - aScore;
  const aConfidence = aEntry && typeof aEntry.qualityConfidence === 'number' ? aEntry.qualityConfidence : 0;
  const bConfidence = bEntry && typeof bEntry.qualityConfidence === 'number' ? bEntry.qualityConfidence : 0;
  if (aConfidence !== bConfidence) return bConfidence - aConfidence;
  const rankDiff = searchSiteGradeRank(a, aEntry) - searchSiteGradeRank(b, bEntry);
  if (rankDiff !== 0) return rankDiff;
  const aSpeed = aEntry && typeof aEntry.speedMs === 'number' && isFinite(aEntry.speedMs) ? aEntry.speedMs : Number.POSITIVE_INFINITY;
  const bSpeed = bEntry && typeof bEntry.speedMs === 'number' && isFinite(bEntry.speedMs) ? bEntry.speedMs : Number.POSITIVE_INFINITY;
  if (aSpeed !== bSpeed) return aSpeed - bSpeed;
  return String(a.name || a.key).localeCompare(String(b.name || b.key), getLang() === 'zh' ? 'zh-CN' : 'en');
}

function compareByQualityPoolOrder(a, b, qualityMap, rankMaps) {
  const aRank = rankMaps && rankMaps.global ? rankMaps.global.get(a.key) : undefined;
  const bRank = rankMaps && rankMaps.global ? rankMaps.global.get(b.key) : undefined;
  if (aRank !== undefined || bRank !== undefined) {
    if (aRank === undefined) return 1;
    if (bRank === undefined) return -1;
    if (aRank !== bRank) return aRank - bRank;
  }
  return compareSearchSites(a, b, qualityMap);
}

function renderSearchSources() {
  if (sqSearchRenderPending) return;
  captureSearchTableScroll();
  const pinnedKeyList = [...new Set([...sqPinnedKeys, ...sqCategoryPinnedKeys])];
  const pinnedFallbackOrder = new Map(pinnedKeyList.map((key, index) => [key, index]));
  pinnedKeyList.sort(function(a, b) {
    const aTime = Date.parse(sqPinSelectedAt[a]);
    const bTime = Date.parse(sqPinSelectedAt[b]);
    const aValid = Number.isFinite(aTime);
    const bValid = Number.isFinite(bTime);
    if (aValid && bValid && aTime !== bTime) return aTime - bTime;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return (pinnedFallbackOrder.get(a) || 0) - (pinnedFallbackOrder.get(b) || 0);
  });
  const pinnedKeys = new Set(pinnedKeyList);
  const pinnedOrder = new Map(pinnedKeyList.map((key, index) => [key, index]));
  const qualityMap = qualityEntryByKey();
  const input = $('sqSourceFilter');
  const select = $('sqGradeFilter');
  const query = input ? String(input.value || '').trim().toLowerCase() : '';
  const gradeFilter = select ? String(select.value || 'all') : 'all';
  const rankMaps = qualityRankingMaps(sqAllSites, qualityMap);
  const matches = function(s) {
    const entry = qualityMap.get(s.key);
    const isBlocked = sqBlockedKeys.has(s.key) || s.blocked === true;
    if (gradeFilter === 'pinned') {
      if (!pinnedOrder.has(s.key)) return false;
    } else if (gradeFilter === 'blocked') {
      if (!isBlocked) return false;
    } else if (gradeFilter !== 'all') {
      if (!entry || entry.grade !== gradeFilter) return false;
    }
    if (!query) return true;
    return String(s.key || '').toLowerCase().includes(query)
      || String(s.name || '').toLowerCase().includes(query);
  };
  const compare = function(a, b) {
    const aPinned = pinnedOrder.has(a.key);
    const bPinned = pinnedOrder.has(b.key);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (aPinned && bPinned) return (pinnedOrder.get(a.key) || 0) - (pinnedOrder.get(b.key) || 0);
    return compareByQualityPoolOrder(a, b, qualityMap, rankMaps);
  };
  const allSites = sqAllSites.filter(s => !(sqBlockedKeys.has(s.key) || s.blocked === true)).sort(compare);
  const blockedAll = (sqBlockedSites || []).slice().sort(function(a, b) {
    return compareByQualityPoolOrder(a, b, qualityMap, rankMaps);
  });
  const blocked = blockedAll.filter(matches);
  const excluded = (sqExcludedSites || []).slice()
    .filter(s => !(sqBlockedKeys.has(s.key) || s.blocked === true))
    .sort(function(a, b) { return compareByQualityPoolOrder(a, b, qualityMap, rankMaps); })
    .filter(matches);
  const categoryBuckets = { xml: [], json: [], jar: [], js: [], remote: [], other: [] };
  allSites.forEach(function(s) {
    const category = sourceCategoryOf(s);
    (categoryBuckets[category] || categoryBuckets.other).push(s);
  });
  const filteredCategoryBuckets = { xml: [], json: [], jar: [], js: [], remote: [], other: [] };
  Object.keys(categoryBuckets).forEach(function(key) {
    filteredCategoryBuckets[key] = categoryBuckets[key].filter(matches);
  });

  const count = $('sqSourceFilterCount');
  if (count) {
    const unique = new Set();
    Object.keys(filteredCategoryBuckets).forEach(key => filteredCategoryBuckets[key].forEach(s => unique.add(s.key)));
    excluded.forEach(s => unique.add(s.key));
    blocked.forEach(s => unique.add(s.key));
    count.textContent = (query || gradeFilter !== 'all') ? t('sqFilterMatched') + ': ' + unique.size : '';
  }

  const visibleLimit = 1000;
  const tableHeader = function() {
    return '<thead><tr><th style="width:30px">#</th><th>' + t('sqKey') + '</th><th>' + t('sqName') + '</th><th>' + t('sqSource') + '</th><th>' + t('sqGrade') + '</th><th>' + t('sqRank') + '</th><th>' + t('sqSpeedStatus') + '</th><th style="width:280px;text-align:right">' + t('sqAction') + '</th></tr></thead><tbody>';
  };
  const tableHeaderWithReason = function() {
    return '<thead><tr><th style="width:30px">#</th><th>' + t('sqKey') + '</th><th>' + t('sqName') + '</th><th>' + t('sqSource') + '</th><th>' + t('sqReason') + '</th><th>' + t('sqRank') + '</th><th>' + t('sqSpeedStatus') + '</th><th style="width:190px;text-align:right">' + t('sqAction') + '</th></tr></thead><tbody>';
  };
  const row = function(s, withReason, index) {
    const isBlocked = sqBlockedKeys.has(s.key) || s.blocked === true;
    const entry = qualityMap.get(s.key);
    const grade = entry ? entry.grade : null;
    const isGlobalPinned = sqPinnedKeys.has(s.key);
    const isCategoryPinned = sqCategoryPinnedKeys.has(s.key);
    const isPinned = isGlobalPinned || isCategoryPinned;
    let rowHtml = '<tr style="border-bottom:1px solid var(--border)' + (isBlocked ? ';opacity:0.55;text-decoration:line-through' : isPinned ? ';background:var(--bg-hover)' : '') + '">';
    rowHtml += '<td style="padding:4px;width:30px;color:var(--text-secondary)">' + (typeof index === 'number' ? index + 1 : '') + '</td>';
    rowHtml += '<td style="padding:4px;font-family:var(--mono);font-size:0.75rem">' + escHtml(s.key) + '</td>';
    rowHtml += '<td style="padding:4px">' + escHtml(s.name || s.key) + (isGlobalPinned ? ' <span style="color:var(--primary);font-size:0.7rem">' + t('sqPinnedGlobal') + '</span>' : '') + (isCategoryPinned ? ' <span style="color:var(--primary);font-size:0.7rem">' + t('sqPinnedCategory') + '</span>' : '') + (isBlocked ? ' <span style="color:var(--red);font-size:0.7rem">' + t('sqBlocked') + '</span>' : '') + '</td>';
    rowHtml += '<td style="padding:4px;white-space:nowrap">' + escHtml(sourceCategoryLabel(sourceCategoryOf(s))) + '</td>';
    if (withReason) {
      rowHtml += '<td style="padding:4px;white-space:nowrap;color:var(--text-secondary)">' + escHtml(qualityReasonLabel(s.qualityReason)) + '</td>';
    } else {
      rowHtml += '<td style="padding:4px;white-space:nowrap;color:' + qualityGradeColor(grade) + '">' + qualityGradeLabel(grade) + ' · ' + qualityScoreLabel(entry) + '</td>';
    }
    const globalRank = rankMaps.global.get(s.key);
    const categoryRank = rankMaps.category.get(s.key);
    rowHtml += '<td style="padding:4px;white-space:nowrap;font-family:var(--mono);font-size:0.75rem">总第 ' + (globalRank || '-') + ' / 类别第 ' + (categoryRank || '-') + '</td>';
    rowHtml += '<td style="padding:4px;white-space:nowrap;font-family:var(--mono);font-size:0.75rem">' + qualitySpeedLabel(entry) + ' · ' + qualityConfidenceLabel(entry) + '</td>';
    rowHtml += '<td style="padding:4px;width:280px;text-align:right;white-space:nowrap">';
    if (!isBlocked) {
      if (isPinned) {
        rowHtml += '<button class="btn btn-sm" style="padding:1px 6px;font-size:0.7rem" onclick="togglePin(&quot;' + escHtml(s.key) + '&quot;)">' + t('sqUnpin') + '</button> ';
      } else {
        rowHtml += '<button class="btn btn-sm" style="padding:1px 6px;font-size:0.7rem" onclick="togglePin(&quot;' + escHtml(s.key) + '&quot;, &quot;global&quot;)">' + t('sqPinGlobal') + '</button> ';
        rowHtml += '<button class="btn btn-sm" style="padding:1px 6px;font-size:0.7rem" onclick="togglePin(&quot;' + escHtml(s.key) + '&quot;, &quot;category&quot;)">' + t('sqPinCategory') + '</button> ';
      }
    }
    rowHtml += '<button class="btn btn-sm" style="padding:1px 6px;font-size:0.7rem;color:var(--red)" onclick="toggleBlocked(&quot;' + escHtml(s.key) + '&quot;)">' + (isBlocked ? t('sqUnblock') : t('sqBlock')) + '</button>';
    rowHtml += '</td></tr>';
    return rowHtml;
  };
  const section = function(titleKey, descKey, scrollKey, items, withReason, countOverride) {
    const displayedCount = typeof countOverride === 'number' ? countOverride : items.length;
    let out = '<div style="margin-bottom:14px">';
    out += '<div style="margin-bottom:6px"><strong>' + t(titleKey) + ' (' + displayedCount + ')</strong>';
    out += ' <span style="font-size:0.75rem;color:var(--text-secondary)">— ' + t(descKey) + '</span></div>';
    out += '<div class="sq-table-wrap' + (scrollKey ? ' is-' + scrollKey : '') + '" data-sq-scroll="' + scrollKey + '"><table class="sq-table">';
    out += withReason ? tableHeaderWithReason() : tableHeader();
    const visible = items.slice(0, visibleLimit);
    visible.forEach(function(s, index) { out += row(s, withReason, index); });
    if (items.length > visibleLimit) out += '<tr><td colspan="8" style="padding:4px;color:var(--text-secondary)">还有 ' + (items.length - visibleLimit) + ' 项未显示</td></tr>';
    out += '</tbody></table></div></div>';
    return out;
  };

  const noSearchFilter = !query && gradeFilter === 'all';
  const countFor = function(category, filteredItems) {
    if (!noSearchFilter) return filteredItems.length;
    const serverCount = sqDistributableCategoryCounts && typeof sqDistributableCategoryCounts[category] === 'number'
      ? sqDistributableCategoryCounts[category]
      : null;
    const localCount = filteredItems.length;
    return serverCount === null ? localCount : serverCount;
  };

  let html = '';
  html += section('sqXmlSources', 'sqXmlDesc', 'xml', filteredCategoryBuckets.xml, false, countFor('xml', filteredCategoryBuckets.xml));
  html += section('sqJsonSources', 'sqJsonDesc', 'json', filteredCategoryBuckets.json, false, countFor('json', filteredCategoryBuckets.json));
  html += section('sqJarSources', 'sqJarDesc', 'jar', filteredCategoryBuckets.jar, false, countFor('jar', filteredCategoryBuckets.jar));
  html += section('sqJsSources', 'sqJsDesc', 'js', filteredCategoryBuckets.js, false, countFor('js', filteredCategoryBuckets.js));
  html += section('sqRemoteSources', 'sqRemoteDesc', 'remote', filteredCategoryBuckets.remote, false, countFor('remote', filteredCategoryBuckets.remote));
  html += section('sqUncategorizedSources', 'sqUncategorizedDesc', 'other', filteredCategoryBuckets.other, false, countFor('other', filteredCategoryBuckets.other));
  html += section('sqExcludedSources', 'sqExcludedDesc', 'excluded', excluded, true);
  html += section('sqBlockedSources', 'sqBlockedDescLong', 'blocked', blocked, true);

  if (excluded.length + blocked.length + Object.keys(filteredCategoryBuckets).reduce((sum, key) => sum + filteredCategoryBuckets[key].length, 0) === 0) {
    html += '<div style="padding:8px;color:var(--text-secondary)">' + t('sqFilterNoMatch') + '</div>';
  }

  if (html === sqLastRenderedHtml) return;
  sqLastRenderedHtml = html;
  $('sqSelectedTable').innerHTML = html;
  restoreSearchTableScroll();
  bindSearchTableScroll();
}

function sourceCategoryLabel(category) {
  if (category === 'xml') return t('sqXml');
  if (category === 'json') return t('sqJson');
  if (category === 'jar') return t('sqJar');
  if (category === 'js') return t('sqJs');
  if (category === 'remote') return t('sqRemote');
  return t('sqOther');
}

function escHtml(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

async function togglePin(key, scope) {
  if (sqBlockedKeys.has(key)) return;
  const isPinned = sqPinnedKeys.has(key) || sqCategoryPinnedKeys.has(key);
  try {
    const res = await auth.authFetch('/admin/search-quota/pinned', {
      method: isPinned ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys: [key], scope: scope === 'category' ? 'category' : 'global' }),
    });
    if (res.ok) {
      const d = await res.json();
      sqPinnedKeys = new Set(d.pinnedKeys || []);
      sqCategoryPinnedKeys = new Set(d.categoryPinnedKeys || []);
      sqPinSelectedAt = d.pinSelectedAt && typeof d.pinSelectedAt === 'object' ? d.pinSelectedAt : {};
      renderSearchSources();
    }
  } catch {}
}

async function toggleBlocked(key) {
  const next = new Set(sqBlockedKeys);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  try {
    const res = await auth.authFetch('/admin/search-quota', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blockedKeys: [...next] }),
    });
    if (res.ok) {
      const d = await res.json();
      sqBlockedKeys = new Set(d.blockedKeys || []);
      sqPinnedKeys = new Set(d.pinnedKeys || []);
      sqCategoryPinnedKeys = new Set(d.categoryPinnedKeys || []);
      sqPinSelectedAt = d.pinSelectedAt && typeof d.pinSelectedAt === 'object' ? d.pinSelectedAt : {};
      renderSearchSources();
    }
  } catch {}
}

// --- Refresh ---
function setRefreshButtonState(running) {
  const btn = $('refreshBtn');
  if (!btn) return;
  btn.textContent = running ? t('aggregateNowRunning') : t('aggregateNow');
  btn.className = running ? 'btn btn-sm loading' : 'btn btn-sm';
  btn.disabled = running;
}

async function pollAggregationStatus() {
  let attempts = 0;
  const poll = async () => {
    attempts += 1;
    try {
      const res = await auth.authFetch('/admin/aggregation-status');
      if (!res.ok) throw new Error('status unavailable');
      const status = await res.json();
      if (status.running) {
        const elapsed = Math.round((status.elapsedMs || 0) / 1000);
        const phase = status.phase ? ' (' + status.phase + ', ' + elapsed + 's)' : ' (' + elapsed + 's)';
        const btn = $('refreshBtn');
        if (btn) btn.textContent = t('aggregateNowRunning') + phase;
        if (attempts < 600) setTimeout(poll, 2000);
        return;
      }
      setRefreshButtonState(false);
      await loadStatus();
      const result = status.lastResult || status;
      if (result.timedOut) toast(t('refreshTimedOut'), 'error');
      else if (result.completed) toast(t('aggregationCompleted'));
      else if (result.message) toast(result.message, 'error');
      else toast(t('refreshFailed'), 'error');
      return;
    } catch {
      if (attempts < 5) {
        setTimeout(poll, 2000);
      } else {
        setRefreshButtonState(false);
      }
    }
  };
  void poll();
}

async function triggerRefresh() {
  setRefreshButtonState(true);

  try {
    const res = await auth.authFetch('/refresh', { method: 'POST' });
    const d = await res.json().catch(() => ({}));
    if (res.status === 409 || d.skipped) {
      toast(t('aggregationAlreadyRunning'));
      void pollAggregationStatus();
      return;
    }
    if (!res.ok || !d.success) {
      setRefreshButtonState(false);
      toast(d.error || t('refreshFailed'), 'error');
      return;
    }
    if (d.started || d.timedOut) {
      toast(t('aggregationStarted'));
      void pollAggregationStatus();
      return;
    }
    setRefreshButtonState(false);
    toast(d.completed ? t('aggregationCompleted') : t('refreshFailed'), d.completed ? 'success' : 'error');
    setTimeout(loadStatus, 1000);
  } catch {
    setRefreshButtonState(false);
    toast(t('networkError'), 'error');
  }
}

// --- Client Authentication & Source Distribution ---
let credentialDistribution = {
  requireAuth: false,
  authCodes: [],
};

const CLIENT_BUCKET_QUALITY_KEYS = ['excellent', 'good', 'usable', 'untestable'];
const SOURCE_CATEGORY_KEYS = ['xml', 'json', 'jar', 'js', 'remote', 'other'];
let credentialSiteTypes = new Set();

function normalizeCredentialSiteTypeValues(value) {
  const out = [];
  if (SOURCE_CATEGORY_KEYS.includes(value)) return [value];
  const legacy = String(value);
  if (legacy === '0') out.push('xml');
  else if (legacy === '1') out.push('json');
  else if (legacy === '3') out.push('jar', 'js');
  else if (legacy === '4') out.push('remote');
  return out;
}

function rememberCredentialSiteTypes(sites, configuredTypes) {
  const next = new Set();
  for (const site of Array.isArray(sites) ? sites : []) {
    next.add(sourceCategoryOf(site));
  }
  for (const value of Array.isArray(configuredTypes) ? configuredTypes : []) {
    normalizeCredentialSiteTypeValues(value).forEach(key => next.add(key));
  }
  credentialSiteTypes = next;
}

function credentialTypeLabel(key) {
  return sourceCategoryLabel(key);
}

function normalizeClientBucketMap(raw, allowedKeys) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of allowedKeys || []) {
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const limit = Math.floor(value);
    if (limit === -1) out[key] = -1;
    else if (limit >= 0) out[key] = limit;
  }
  return out;
}

function normalizeClientBucketLimitsForAvailable(raw) {
  const normalized = normalizeClientBucketLimits(raw);
  if (!normalized) return undefined;
  const result = {};
  for (const group of ['quality', 'type']) {
    const source = normalized[group];
    if (!source) continue;
    const next = {};
    for (const key of Object.keys(source)) {
      const value = source[key];
      if (typeof value === 'number' && value > 0 && sourceBucketAvailableCount(group, key) === 0) {
        next[key] = 0;
      } else {
        next[key] = value;
      }
    }
    if (Object.keys(next).length) result[group] = next;
  }
  return Object.keys(result).length ? result : undefined;
}

function normalizeClientBucketTypeMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of SOURCE_CATEGORY_KEYS) {
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const limit = Math.floor(value);
    if (limit === -1) out[key] = -1;
    else if (limit >= 0) out[key] = limit;
  }
  for (const value of Object.keys(raw)) {
    const legacyLimit = typeof raw[value] === 'number' && Number.isFinite(raw[value]) ? Math.floor(raw[value]) : NaN;
    if (!Number.isFinite(legacyLimit)) continue;
    for (const key of normalizeCredentialSiteTypeValues(value)) {
      if (out[key] === undefined) out[key] = legacyLimit === -1 ? -1 : Math.max(0, legacyLimit);
    }
  }
  return out;
}

function normalizeClientBucketLimits(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const quality = normalizeClientBucketMap(raw.quality, CLIENT_BUCKET_QUALITY_KEYS);
  const type = normalizeClientBucketTypeMap(raw.type);
  const result = {};
  if (Object.keys(quality).length) result.quality = quality;
  if (Object.keys(type).length) result.type = type;
  return Object.keys(result).length ? result : undefined;
}

function parseCredentialLimit(value, fallback) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number)) return fallback;
  if (number === -1 || number >= 0) return number;
  return fallback;
}

function clientLimitLabel(value) {
  if (value === -1) return t('credentialBucketAll');
  if (value === 0) return t('credentialBucketNone');
  return t('credentialBucketCustom') + ' ' + value;
}

function normalizeClientAuthCode(item, index) {
  const now = new Date().toISOString();
  const pinnedKeys = Array.isArray(item && item.pinnedKeys)
    ? [...new Set(item.pinnedKeys.filter((key) => typeof key === 'string' && key.trim()).map((key) => key.trim()))]
    : [];
  const globalPinned = new Set(pinnedKeys);
  const categoryPinnedKeys = Array.isArray(item && item.categoryPinnedKeys)
    ? [...new Set(item.categoryPinnedKeys.filter((key) => typeof key === 'string' && key.trim()).map((key) => key.trim()))]
      .filter((key) => !globalPinned.has(key))
    : [];
  const pinnedSet = new Set([...pinnedKeys, ...categoryPinnedKeys]);
  const rawPinSelectedAt = item && item.pinSelectedAt && typeof item.pinSelectedAt === 'object' && !Array.isArray(item.pinSelectedAt)
    ? item.pinSelectedAt
    : {};
  const pinSelectedAt = {};
  Object.keys(rawPinSelectedAt).forEach(function(key) {
    const value = rawPinSelectedAt[key];
    if (pinnedSet.has(key) && typeof value === 'string' && Number.isFinite(Date.parse(value))) {
      pinSelectedAt[key] = new Date(Date.parse(value)).toISOString();
    }
  });
  return {
    id: (item && item.id) || ('auth_' + Date.now().toString(36) + '_' + index),
    label: (item && item.label) || (t('credentialDefaultLabel') + ' ' + (index + 1)),
    code: (item && item.code) || '',
    enabled: !item || item.enabled !== false,
    selectionMode: item && (item.selectionMode === 'category' || item.selectionMode === 'simple')
      ? item.selectionMode
      : ((item && item.bucketLimits) ? 'category' : 'simple'),
    maxSites: parseCredentialLimit(item && item.maxSites, parseCredentialLimit(item && item.maxSearchable, -1)),
    bucketLimits: normalizeClientBucketLimits(item && item.bucketLimits),
    // 旧版 all/search/selected/custom 策略仍需在保存其他字段时原样保留，
    // 避免管理页归一化把 custom 白名单静默扩大为 all。新 UI 不再暴露该字段。
    sourceMode: ['all', 'search', 'selected', 'custom'].includes(item && item.sourceMode)
      ? item.sourceMode
      : 'all',
    selectedKeys: Array.isArray(item && item.selectedKeys)
      ? [...new Set(item.selectedKeys.filter((key) => typeof key === 'string' && key.trim()).map((key) => key.trim()))]
      : [],
    pinnedKeys,
    categoryPinnedKeys,
    pinSelectedAt,
    attachLives: item && typeof item.attachLives === 'boolean' ? item.attachLives : undefined,
    createdAt: (item && item.createdAt) || now,
    updatedAt: (item && item.updatedAt) || now,
  };
}

function newCredentialAuthCode() {
  const bytes = new Uint8Array(9);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  const random = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
  const now = new Date().toISOString();
  return normalizeClientAuthCode({
    id: 'auth_' + random,
    label: t('credentialDefaultLabel') + ' ' + (credentialDistribution.authCodes.length + 1),
    code: random,
    enabled: true,
    selectionMode: 'simple',
    maxSites: -1,
    sourceMode: 'all',
    selectedKeys: [],
    pinnedKeys: [],
    categoryPinnedKeys: [],
    pinSelectedAt: {},
    attachLives: liveDistPolicy.attachToAuth !== false,
    createdAt: now,
    updatedAt: now,
  }, credentialDistribution.authCodes.length);
}

function syncCredentialDistributionForm() {
  const requireAuth = $('credentialRequireAuth');
  if (requireAuth) requireAuth.checked = credentialDistribution.requireAuth === true;
  renderCredentialDistribution();
}

function credentialModeSummary(item) {
  const isCategory = item.selectionMode === 'category';
  const parts = [isCategory ? t('sourceSelectionCategory') : t('sourceSelectionSimple')];
  if (isCategory) {
    const quality = item.bucketLimits && item.bucketLimits.quality || {};
    const type = item.bucketLimits && item.bucketLimits.type || {};
    const selected = [...Object.values(quality), ...Object.values(type)].filter((value) => value !== -1 && value !== undefined).length;
    parts.push(t('credentialBucketLimits') + ' ' + selected);
  } else {
    parts.push(t('rootSourceCount') + ' ' + clientLimitLabel(item.maxSites));
  }
  return parts.join(' · ');
}

function addLabeledInput(container, labelText, input) {
  const wrap = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'form-label';
  label.textContent = labelText;
  wrap.appendChild(label);
  wrap.appendChild(input);
  container.appendChild(wrap);
  return wrap;
}

function createCredentialLimitControl(labelText, value, onChange) {
  const wrap = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'form-label';
  label.textContent = labelText;
  wrap.appendChild(label);

  const row = document.createElement('div');
  row.className = 'credential-inline';
  row.style.gap = '6px';
  const select = document.createElement('select');
  select.className = 'nt-input';
  select.style.minWidth = '112px';
  [['all', t('credentialBucketAll')], ['none', t('credentialBucketNone')], ['custom', t('credentialBucketCustom')]].forEach(([optionValue, text]) => {
    const option = document.createElement('option');
    option.value = optionValue;
    option.textContent = text;
    select.appendChild(option);
  });
  const number = document.createElement('input');
  number.type = 'number';
  number.min = '1';
  number.className = 'nt-input';
  number.style.width = '80px';
  number.placeholder = 'N';

  let current = value;
  const sync = () => {
    if (current === -1) {
      select.value = 'all';
      number.value = '';
    } else if (current === 0) {
      select.value = 'none';
      number.value = '';
    } else {
      select.value = 'custom';
      number.value = String(current);
    }
    number.disabled = select.value !== 'custom';
  };
  const commit = (next) => {
    current = next;
    sync();
    onChange(current);
  };
  select.onchange = () => {
    if (select.value === 'all') commit(-1);
    else if (select.value === 'none') commit(0);
    else commit(Math.max(1, parseInt(number.value, 10) || 1));
  };
  number.oninput = () => {
    if (select.value !== 'custom') return;
    current = Math.max(1, parseInt(number.value, 10) || 1);
    onChange(current);
  };
  sync();
  row.appendChild(select);
  row.appendChild(number);
  wrap.appendChild(row);
  return wrap;
}

function renderCredentialBucketControls(container, item) {
  if (!container || !item) return;
  renderSourceBucketControls(container, item.bucketLimits, function(group, key, value) {
    if (!item.bucketLimits) item.bucketLimits = {};
    if (!item.bucketLimits[group]) item.bucketLimits[group] = {};
    item.bucketLimits[group][key] = value;
    item.updatedAt = new Date().toISOString();
    const card = container.closest('.credential-card');
    const summary = card && card.querySelector('.credential-pill');
    if (summary) summary.textContent = credentialModeSummary(item);
  });
}

async function saveCredentialAuthCode(item, index, button) {
  if (item.selectionMode === 'category') {
    item.bucketLimits = normalizeClientBucketLimitsForAvailable(item.bucketLimits);
  }
  item.updatedAt = new Date().toISOString();
  button.disabled = true;
  button.textContent = t('saving');
  try {
    const res = await auth.authFetch('/admin/client-distribution/auth-codes/' + encodeURIComponent(item.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('saveFailed'));
    const savedItem = Array.isArray(data.authCodes)
      ? data.authCodes.find((entry) => entry && entry.id === item.id)
      : null;
    if (!savedItem) throw new Error(t('saveFailed'));
    Object.assign(item, normalizeClientAuthCode(savedItem, index));
    button.textContent = t('saved');
    toast(t('saved'), 'success');
    setTimeout(() => {
      if (!button.isConnected) return;
      button.textContent = t('save');
      button.disabled = false;
    }, 1600);
  } catch (error) {
    button.disabled = false;
    button.textContent = t('save');
    toast(error && error.message ? error.message : error, 'error');
  }
}

function renderCredentialDistribution() {
  const requireEl = $('credentialRequireAuth');
  if (requireEl) credentialDistribution.requireAuth = requireEl.checked;
  const list = $('credentialDistributionList');
  if (!list) return;
  list.innerHTML = '';
  const codes = Array.isArray(credentialDistribution.authCodes) ? credentialDistribution.authCodes : [];
  if (codes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'credential-help';
    empty.textContent = t('credentialNoCodes');
    list.appendChild(empty);
  }

  codes.forEach((rawItem, index) => {
    const item = normalizeClientAuthCode(rawItem, index);
    codes[index] = item;
    const card = document.createElement('div');
    const isExpanded = credentialDetailsExpanded.has(item.id);
    card.className = 'credential-auth-card credential-card' + (isExpanded ? '' : ' collapsed');
    card.setAttribute('data-auth-id', item.id);

    const top = document.createElement('div');
    top.className = 'credential-card-head';
    const title = document.createElement('div');
    title.className = 'credential-card-title';
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = item.enabled !== false;
    enabled.onchange = () => { item.enabled = enabled.checked; item.updatedAt = new Date().toISOString(); };
    const titleText = document.createElement('strong');
    titleText.style.color = 'var(--text-bright)';
    titleText.textContent = item.label || (t('authDefaultLabel') + ' ' + (index + 1));
    const summary = document.createElement('span');
    summary.className = 'credential-pill';
    summary.textContent = credentialModeSummary(item);
    title.appendChild(enabled);
    title.appendChild(titleText);
    title.appendChild(summary);

    const summaryActions = document.createElement('div');
    summaryActions.className = 'credential-card-actions';
    const toggleDetails = document.createElement('button');
    toggleDetails.className = 'btn btn-sm';
    toggleDetails.textContent = isExpanded ? t('hideSourceSettings') : t('showSourceSettings');
    toggleDetails.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    const copyAuth = document.createElement('button');
    copyAuth.className = 'btn btn-sm';
    copyAuth.textContent = t('credentialCopyAuth');
    copyAuth.onclick = () => copyClientLink(window.location.origin + '/auth/' + encodeURIComponent(item.code || '') + '/');
    const copyLive = document.createElement('button');
    copyLive.className = 'btn btn-sm';
    copyLive.textContent = t('credentialCopyLive');
    copyLive.onclick = () => copyClientLink(window.location.origin + '/auth/' + encodeURIComponent(item.code || '') + '/live');
    const remove = document.createElement('button');
    remove.className = 'btn btn-sm btn-danger';
    remove.textContent = t('credentialDelete');
    remove.onclick = () => { credentialDistribution.authCodes.splice(index, 1); credentialDetailsExpanded.delete(item.id); renderCredentialDistribution(); };
    const save = document.createElement('button');
    save.className = 'btn btn-sm';
    save.textContent = t('save');
    save.onclick = () => saveCredentialAuthCode(item, index, save);
    summaryActions.appendChild(toggleDetails);
    summaryActions.appendChild(copyAuth);
    summaryActions.appendChild(copyLive);
    summaryActions.appendChild(remove);
    summaryActions.appendChild(save);
    top.appendChild(title);
    top.appendChild(summaryActions);
    card.appendChild(top);

    const details = document.createElement('div');
    details.className = 'credential-details' + (isExpanded ? ' open' : '');
    toggleDetails.onclick = () => {
      const next = !credentialDetailsExpanded.has(item.id);
      if (next) credentialDetailsExpanded.add(item.id); else credentialDetailsExpanded.delete(item.id);
      details.classList.toggle('open', next);
      card.classList.toggle('collapsed', !next);
      toggleDetails.textContent = next ? t('hideSourceSettings') : t('showSourceSettings');
      toggleDetails.setAttribute('aria-expanded', next ? 'true' : 'false');
    };

    const grid = document.createElement('div');
    grid.className = 'credential-auth-grid';

    const labelInput = document.createElement('input');
    labelInput.className = 'nt-input';
    labelInput.value = item.label || '';
    labelInput.oninput = () => { item.label = labelInput.value; item.updatedAt = new Date().toISOString(); titleText.textContent = labelInput.value || (t('authDefaultLabel') + ' ' + (index + 1)); };
    addLabeledInput(grid, t('credentialCodeLabel'), labelInput);

    const codeInput = document.createElement('input');
    codeInput.className = 'nt-input';
    codeInput.value = item.code || '';
    codeInput.oninput = () => { item.code = codeInput.value.trim(); item.updatedAt = new Date().toISOString(); };
    addLabeledInput(grid, t('credentialCodeValue'), codeInput);

    const selectionSelect = document.createElement('select');
    selectionSelect.className = 'nt-input';
    [['simple', t('sourceSelectionSimple')], ['category', t('sourceSelectionCategory')]].forEach(([value, text]) => { const option = document.createElement('option'); option.value = value; option.textContent = text; selectionSelect.appendChild(option); });
    selectionSelect.value = item.selectionMode;
    selectionSelect.onchange = () => {
      item.selectionMode = selectionSelect.value;
      if (item.selectionMode === 'simple') item.bucketLimits = undefined;
      item.updatedAt = new Date().toISOString();
      renderCredentialDistribution();
    };
    addLabeledInput(grid, t('sourceSelectionMode'), selectionSelect);

    const simpleLimit = createCredentialLimitControl(t('rootSourceCount'), item.maxSites, (value) => {
      item.maxSites = value;
      item.updatedAt = new Date().toISOString();
      summary.textContent = credentialModeSummary(item);
    });
    simpleLimit.style.display = item.selectionMode === 'simple' ? '' : 'none';
    grid.appendChild(simpleLimit);

    const bucketPanel = document.createElement('div');
    bucketPanel.className = 'credential-bucket-panel';
    bucketPanel.style.gridColumn = '1 / -1';
    bucketPanel.style.display = item.selectionMode === 'category' ? '' : 'none';
    const bucketTitle = document.createElement('div');
    bucketTitle.className = 'form-label';
    bucketTitle.textContent = t('credentialBucketLimits');
    bucketPanel.appendChild(bucketTitle);
    const bucketHint = document.createElement('div');
    bucketHint.className = 'credential-help';
    bucketHint.textContent = t('credentialBucketLimitsHint');
    bucketPanel.appendChild(bucketHint);
    const bucketControls = document.createElement('div');
    bucketControls.className = 'credential-bucket-controls';
    bucketPanel.appendChild(bucketControls);
    renderCredentialBucketControls(bucketControls, item);
    details.appendChild(grid);
    details.appendChild(bucketPanel);

    const attachWrap = document.createElement('label');
    attachWrap.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)';
    const attachInput = document.createElement('input');
    attachInput.type = 'checkbox';
    attachInput.checked = item.attachLives !== undefined ? item.attachLives !== false : (liveDistPolicy.attachToAuth !== false);
    attachInput.onchange = () => { item.attachLives = attachInput.checked; item.updatedAt = new Date().toISOString(); };
    const attachText = document.createElement('span');
    attachText.textContent = t('liveAttachPerAuth');
    const attachHint = document.createElement('span');
    attachHint.style.cssText = 'font-size:0.75rem;color:var(--text-secondary)';
    attachHint.textContent = t('liveAttachPerAuthHint');
    attachWrap.appendChild(attachInput);
    attachWrap.appendChild(attachText);
    attachWrap.appendChild(attachHint);
    details.appendChild(attachWrap);

    card.appendChild(details);
    list.appendChild(card);
  });

  const status = $('credentialDistributionStatus');
  if (status) {
    const summary = t('credentialConfiguredSources').replace('{count}', String(codes.length));
    status.textContent = summary + ' · ' + (requireEl && requireEl.checked ? t('credentialRequireAuth') : t('credentialRootPolicyFree'));
  }
}

function addCredentialAuthCode() {
  if (!Array.isArray(credentialDistribution.authCodes)) credentialDistribution.authCodes = [];
  const item = newCredentialAuthCode();
  credentialDistribution.authCodes.push(item);
  credentialDetailsExpanded.add(item.id);
  renderCredentialDistribution();
}

async function saveRootAttachLives() {
  const box = $('rootAttachLivesCheck');
  const status = $('rootAttachLivesStatus');
  if (!box) return;
  const checked = !!box.checked;
  liveDistPolicy.attachToRoot = checked;
  try {
    const res = await auth.authFetch('/admin/live-distribution', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachToRoot: checked }) });
    if (!res.ok) throw new Error('save failed');
    const d = await res.json();
    const dist = d && d.distribution ? d.distribution : {};
    liveDistPolicy.attachToRoot = dist.attachToRoot !== false;
    liveDistPolicy.attachToAuth = dist.attachToAuth !== false;
    if (status) { status.textContent = '✓ ' + t('liveAttachSaved'); setTimeout(function(){ status.textContent = ''; }, 2000); }
  } catch (e) {
    if (status) status.textContent = '✗ ' + t('saveFailed');
  }
}

function copyClientLink(link) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(() => toast(t('credentialCopied') + ': ' + link, 'success')).catch(() => {});
  } else {
    window.prompt(t('credentialCopyAuth'), link);
  }
}

async function loadCredentialDistribution() {
  try {
    const [res, cfgRes] = await Promise.all([
      auth.authFetch('/admin/client-distribution'),
      auth.authFetch('/admin/config-data'),
    ]);
    const cfg = cfgRes.ok ? await cfgRes.json() : {};
    const data = res.ok ? await res.json() : {};
    credentialDistribution = {
      requireAuth: data.requireAuth === true,
      authCodes: Array.isArray(data.authCodes) ? data.authCodes.map(normalizeClientAuthCode) : [],
    };
    const configuredTypes = credentialDistribution.authCodes.flatMap((item) => [
      ...Object.keys((item.bucketLimits && item.bucketLimits.type) || {}),
    ]);
    rememberCredentialSiteTypes(cfg.sites, configuredTypes);
    syncCredentialDistributionForm();
    refreshSourceBucketControls();
  } catch {}
}

async function saveCredentialDistribution() {
  const status = $('credentialDistributionStatus');
  const requireEl = $('credentialRequireAuth');
  if (!status || !requireEl) return;
  credentialDistribution.requireAuth = requireEl.checked;
  credentialDistribution.authCodes = (credentialDistribution.authCodes || []).map(function(item) {
    if (item.selectionMode === 'category') {
      item.bucketLimits = normalizeClientBucketLimitsForAvailable(item.bucketLimits);
    }
    return item;
  });
  if (credentialDistribution.requireAuth && !(credentialDistribution.authCodes || []).some((item) => item.enabled !== false)) {
    toast(t('credentialRootRequired'), 'error');
    return;
  }
  for (const item of credentialDistribution.authCodes || []) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(item.code || '')) {
      toast(t('credentialCodeInvalid'), 'error');
      return;
    }
  }
  status.textContent = t('saving');
  try {
    const res = await auth.authFetch('/admin/client-distribution', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentialDistribution),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('saveFailed'));
    credentialDistribution = {
      requireAuth: data.requireAuth === true,
      authCodes: Array.isArray(data.authCodes) ? data.authCodes.map(normalizeClientAuthCode) : [],
    };
    syncCredentialDistributionForm();
    status.textContent = t('saved');
    toast(t('credentialSaved'), 'success');
  } catch (e) {
    status.textContent = '';
    toast((e && e.message ? e.message : e), 'error');
  }
}

// ─── 去重配置 ──────────────────────────────────────────────
async function loadDedupConfig() {
  try {
    const res = await auth.authFetch('/admin/dedup-config');
    const cfg = await res.json();
    $('similarDedupCheck').checked = cfg.similarDedup !== false;
    const pct = Math.round((cfg.similarDedupThreshold || 0.85) * 100);
    $('dedupThreshold').value = pct;
    $('dedupThresholdVal').textContent = pct + '%';
  } catch {}
}
async function saveDedupConfig() {
  try {
    const cfg = {
      similarDedup: $('similarDedupCheck').checked,
      similarDedupThreshold: parseInt($('dedupThreshold').value) / 100,
    };
    const res = await auth.authFetch('/admin/dedup-config', {
      method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(cfg)
    });
    if (res.ok) { $('dedupStatus').textContent = '✓'; setTimeout(() => $('dedupStatus').textContent = '', 2000); }
  } catch {}
}

// ─── 分组排序 ──────────────────────────────────────────────
let groupRules = [];
async function loadGroupOrder() {
  try {
    const res = await auth.authFetch('/admin/group-order');
    const cfg = await res.json();
    $('groupOrderEnabled').checked = cfg.enabled;
    $('groupOrderUnmatched').value = cfg.unmatchedPosition || 'after';
    groupRules = cfg.rules || [];
    renderGroupRules();
  } catch {}
}
function renderGroupRules() {
  const container = $('groupOrderRules');
  if (groupRules.length === 0) { container.innerHTML = '<div style="color:var(--text-dim);font-size:0.85rem">' + t('noGroupRules') + '</div>'; return; }
  let html = '';
  groupRules.forEach((rule, i) => {
    html += '<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;padding:6px 8px;background:var(--surface-2);border-radius:4px">';
    html += '<span style="font-family:var(--mono);font-size:0.8rem;min-width:20px;color:var(--text-dim)">#' + (i+1) + '</span>';
    html += '<input type="text" value="' + esc(rule.name) + '" onchange="updateGroupRule(' + i + ',\\'name\\',this.value)" class="nt-input" style="width:80px" placeholder="Name">';
    html += '<input type="text" value="' + esc(rule.keywords.join(',')) + '" onchange="updateGroupRule(' + i + ',\\'keywords\\',this.value)" class="nt-input" style="flex:1" placeholder="Keywords (comma-separated)">';
    if (i > 0) html += '<button class="btn btn-sm" onclick="moveGroupRule(' + i + ',-1)">▲</button>';
    if (i < groupRules.length - 1) html += '<button class="btn btn-sm" onclick="moveGroupRule(' + i + ',1)">▼</button>';
    html += '<button class="btn btn-sm" style="color:var(--red)" onclick="removeGroupRule(' + i + ')">✕</button>';
    html += '</div>';
  });
  container.innerHTML = html;
}
function addGroupRule() {
  groupRules.push({ name: '', keywords: [] });
  renderGroupRules();
}
function removeGroupRule(i) { groupRules.splice(i, 1); renderGroupRules(); saveGroupOrder(); }
function moveGroupRule(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= groupRules.length) return;
  [groupRules[i], groupRules[j]] = [groupRules[j], groupRules[i]];
  renderGroupRules(); saveGroupOrder();
}
function updateGroupRule(i, field, value) {
  if (field === 'name') groupRules[i].name = value;
  else if (field === 'keywords') groupRules[i].keywords = value.split(',').map(s => s.trim()).filter(Boolean);
  saveGroupOrder();
}
async function saveGroupOrder() {
  try {
    const cfg = {
      enabled: $('groupOrderEnabled').checked,
      unmatchedPosition: $('groupOrderUnmatched').value,
      rules: groupRules,
    };
    const res = await auth.authFetch('/admin/group-order', {
      method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(cfg)
    });
    if (res.ok) { $('groupOrderStatus').textContent = '✓'; setTimeout(() => $('groupOrderStatus').textContent = '', 2000); }
  } catch {}
}

// ─── 背景设置 ──────────────────────────────────────────────
function onBgTypeChange() {
  const t = $('bgType').value;
  $('bgImageGroup').style.display = t === 'image' ? 'block' : 'none';
  $('bgSolidGroup').style.display = t === 'solid' ? 'block' : 'none';
  $('bgGradientGroup').style.display = t === 'gradient' ? 'block' : 'none';
}
async function loadBgSettings() {
  try {
    const res = await auth.authFetch('/admin/bg-settings');
    if (!res.ok) return;
    const cfg = await res.json();
    $('bgType').value = cfg.type || 'default';
    if (cfg.imageUrl) $('bgImageUrl').value = cfg.imageUrl;
    if (cfg.solidColor) $('bgSolidColor').value = cfg.solidColor;
    if (cfg.gradient) $('bgGradient').value = cfg.gradient;
    onBgTypeChange();
  } catch {}
}
async function saveBgSettings() {
  try {
    const cfg = {
      type: $('bgType').value,
      imageUrl: $('bgImageUrl').value,
      solidColor: $('bgSolidColor').value,
      gradient: $('bgGradient').value,
    };
    const res = await auth.authFetch('/admin/bg-settings', {
      method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(cfg)
    });
    if (res.ok) {
      $('bgStatus').textContent = '✓'; setTimeout(() => $('bgStatus').textContent = '', 2000);
      loadBgFromServer();
loadVersion();
    }
  } catch {}
}

// ─── 聚合日志 ──────────────────────────────────────────────
async function loadAggLogs() {
  try {
    const res = await auth.authFetch('/admin/agg-logs?limit=20&compact=1');
    const data = await res.json();
    const logs = data.logs || [];
    if (logs.length === 0) {
      $('aggLogsList').innerHTML = '<div style="color:var(--text-dim)">' + t('noAggregationLogs') + '</div>';
      return;
    }
    let html = '';
    logs.forEach(log => {
      const status = log.success ? '<span style="color:var(--green)">✓</span>' : '<span style="color:var(--red)">✕</span>';
      const time = new Date(log.startTime).toLocaleString();
      const dur = (log.durationMs / 1000).toFixed(1) + 's';
      html += '<div style="padding:8px;margin-bottom:6px;background:var(--surface-2);border-radius:4px;border-left:3px solid ' + (log.success ? 'var(--green)' : 'var(--red)') + '">';
      html += '<div style="display:flex;justify-content:space-between;align-items:center">';
      html += '<span>' + status + ' ' + time + '</span>';
      html += '<span style="font-family:var(--mono);font-size:0.8rem;color:var(--text-dim)">' + dur + '</span>';
      html += '</div>';
      html += '<div style="font-size:0.8rem;color:var(--text-dim);margin-top:4px">';
      html += t('logSources').replace('{ok}', log.okSources).replace('{total}', log.totalSources);
      html += ' &middot; ' + t('logSites').replace('{count}', log.finalSiteCount);
      html += ' &middot; ' + t('logParses').replace('{count}', log.finalParseCount);
      html += ' &middot; ' + t('logLives').replace('{count}', log.finalLiveCount);
      html += '</div>';
      const addedCount = log.addedSiteCount != null ? log.addedSiteCount : (log.addedSites ? log.addedSites.length : 0);
      const removedCount = log.removedSiteCount != null ? log.removedSiteCount : (log.removedSites ? log.removedSites.length : 0);
      const failedCount = log.failedSourceCount != null ? log.failedSourceCount : (log.failedSources ? log.failedSources.length : 0);
      if (addedCount > 0) {
        const shown = (log.addedSites || []).map(s => s.name || s.key).join(', ');
        html += '<div style="font-size:0.8rem;color:var(--green);margin-top:2px">+ ' + esc(shown) + (log.addedTruncated ? ' … +' + (addedCount - (log.addedSites || []).length) + ' more' : '') + '</div>';
      }
      if (removedCount > 0) {
        const shown = (log.removedSites || []).map(s => s.name || s.key).join(', ');
        html += '<div style="font-size:0.8rem;color:var(--red);margin-top:2px">- ' + esc(shown) + (log.removedTruncated ? ' … +' + (removedCount - (log.removedSites || []).length) + ' more' : '') + '</div>';
      }
      if (failedCount > 0) {
        const shown = (log.failedSources || []).map(s => s.name).join(', ');
        html += '<div style="font-size:0.75rem;color:var(--amber);margin-top:2px">' + t('logFailed') + esc(shown) + (log.failedTruncated ? ' … +' + (failedCount - (log.failedSources || []).length) + ' more' : '') + '</div>';
      }
      if (log.errorMessage) {
        html += '<div style="font-size:0.75rem;color:var(--red);margin-top:2px">' + t('logError') + esc(log.errorMessage) + '</div>';
      }
      html += '</div>';
    });
    $('aggLogsList').innerHTML = html;
  } catch {}
}
async function clearAggLogs() {
  if (!confirm(t('clearLogsConfirm'))) return;
  await auth.authFetch('/admin/agg-logs', { method: 'DELETE' });
  loadAggLogs();
}


let liveLogsAbort = null;
function appendLiveLog(entry) {
  const box = $('liveLogsBox');
  if (!box) return;
  const line = entry.ts + ' ' + String(entry.level || '').toUpperCase().padEnd(8) + ' [' + entry.scope + '] ' + entry.message;
  box.textContent += line + '\\n';
  if (box.textContent.length > 80000) box.textContent = box.textContent.slice(-60000);
  box.scrollTop = box.scrollHeight;
}
async function connectLiveLogs() {
  disconnectLiveLogs();
  const status = $('liveLogsStatus');
  const box = $('liveLogsBox');
  if (box) box.textContent = '';
  liveLogsAbort = new AbortController();
  if (status) status.textContent = t('connecting');
  try {
    const res = await fetch('/admin/logs', {
      headers: { 'Authorization': 'Bearer ' + auth.getToken() },
      signal: liveLogsAbort.signal
    });
    if (!res.ok || !res.body) {
      if (status) status.textContent = t('connectionFailed');
      return;
    }
    if (status) status.textContent = t('connected');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += decoder.decode(chunk.value, { stream: true });
      const frames = pending.split('\\n\\n');
      pending = frames.pop() || '';
      for (const frame of frames) {
        const dataLines = frame.split('\\n').filter(line => line.startsWith('data:'));
        if (dataLines.length === 0) continue;
        const data = dataLines.map(line => line.slice(5).trimStart()).join('\\n');
        try { appendLiveLog(JSON.parse(data)); } catch {}
      }
    }
  } catch {
    if (status && liveLogsAbort) status.textContent = t('disconnected');
  } finally {
    liveLogsAbort = null;
  }
}
function disconnectLiveLogs() {
  if (liveLogsAbort) {
    liveLogsAbort.abort();
    liveLogsAbort = null;
  }
  const status = $('liveLogsStatus');
  if (status) status.textContent = '';
}

// ─── 直播禁用 ──────────────
async function loadLiveDisabled() {
  try {
    const r = await auth.authFetch('/admin/live-disabled');
    const d = await r.json();
    $('liveDisabledCheck').checked = d.disabled;
    updateLiveStrategyState();
  } catch {}
}
function updateLiveStrategyState() {
  const disabled = !!$('liveDisabledCheck')?.checked;
  const merged = !!$('liveMergeMerged')?.checked;
  const options = $('liveStrategyOptions');
  if (options) {
    options.querySelectorAll('input, button').forEach((el) => { el.disabled = disabled; });
  }
  const hint = $('liveStrategyHint');
  if (hint) hint.textContent = disabled ? t('liveStrategyDisabledHint') : '';
  const channelUrlControls = $('liveDistChannelUrlControls');
  const channelUrlHint = $('liveDistChannelUrlHint');
  if (channelUrlControls) channelUrlControls.style.display = merged ? 'contents' : 'none';
  if (channelUrlHint) channelUrlHint.style.display = merged ? '' : 'none';
}
async function saveLiveDisabled() {
  const disabled = $('liveDisabledCheck').checked;
  const status = $('liveDisabledStatus');
  try {
    const res = await auth.authFetch('/admin/live-disabled', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({disabled}) });
    if (!res.ok) throw new Error('save failed');
    updateLiveStrategyState();
    status.textContent = '✓';
    setTimeout(() => status.textContent = '', 2000);
  } catch {
    await loadLiveDisabled();
    status.textContent = t('saveFailed');
    status.className = 'status-text error';
    setTimeout(() => { status.textContent = ''; status.className = 'status-text'; }, 3000);
  }
}

// ─── 忽略第三方直播源 ───────
async function loadIgnoreAggregatedLives() {
  try {
    const r = await auth.authFetch('/admin/ignore-aggregated-lives');
    const d = await r.json();
    $('ignoreAggregatedLivesCheck').checked = d.ignore;
  } catch {}
}
async function saveIgnoreAggregatedLives() {
  const ignore = $('ignoreAggregatedLivesCheck').checked;
  await auth.authFetch('/admin/ignore-aggregated-lives', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ignore}) });
  $('ignoreAggregatedLivesStatus').textContent = '✓';
  setTimeout(() => $('ignoreAggregatedLivesStatus').textContent = '', 2000);
}

// ─── 直播合并模式 ──────────
async function loadLiveMergeMode() {
  try {
    const r = await auth.authFetch('/admin/live-merge-mode');
    const d = await r.json();
    const mode = d.mode === 'merged' ? 'merged' : 'separated';
    $('liveMergeSeparated').checked = mode === 'separated';
    $('liveMergeMerged').checked = mode === 'merged';
    updateLiveStrategyState();
  } catch {
    $('liveMergeModeStatus').textContent = t('saveFailed');
  }
}
async function setLiveMergeMode(mode) {
  const normalized = mode === 'merged' ? 'merged' : 'separated';
  const selected = $('liveMergeMerged');
  const previous = selected?.checked ? 'merged' : 'separated';
  const controls = [$('liveMergeSeparated'), $('liveMergeMerged')].filter(Boolean);
  controls.forEach((el) => { el.disabled = true; });
  $('liveMergeModeStatus').textContent = '⏳ 保存中';
  try {
    const res = await auth.authFetch('/admin/live-merge-mode', {
      method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({mode: normalized}),
    });
    if (!res.ok) throw new Error('save failed');
    $('liveMergeSeparated').checked = normalized === 'separated';
    $('liveMergeMerged').checked = normalized === 'merged';
    $('liveMergeModeStatus').textContent = '✓ 已切换，仅下发当前模式';
    setTimeout(() => $('liveMergeModeStatus').textContent = '', 3000);
  } catch {
    $('liveMergeSeparated').checked = previous === 'separated';
    $('liveMergeMerged').checked = previous === 'merged';
    $('liveMergeModeStatus').textContent = '✗ 保存失败，已还原';
  } finally {
    updateLiveStrategyState();
  }
}

// ─── 直播源下发（候选池/质量池/下发池）──────────
let liveDistData = null;
let liveDistBlockSaving = false;
let liveDistPolicy = { selectionMode: 'simple', maxSources: -1, maxUrlsPerChannel: 15, bucketLimits: {}, pinnedKeys: [], categoryPinnedKeys: [], blockedKeys: [], attachToRoot: true, attachToAuth: true };

function liveDistCountsText(counts) {
  return t('liveDistCandidates') + ': ' + (counts.candidates ?? '-')
    + ' / ' + t('liveMergeQualityPool') + ': ' + (counts.qualityPool ?? '-')
    + ' / ' + t('liveDistDelivered') + ': ' + (counts.selected ?? '-');
}

async function loadLiveDistribution() {
  try {
    const res = await auth.authFetch('/admin/live-distribution');
    if (!res.ok) return;
    liveDistData = await res.json();
    const dist = liveDistData.distribution || {};
    liveDistPolicy = {
      selectionMode: dist.selectionMode === 'category' ? 'category' : 'simple',
      maxSources: typeof dist.maxSources === 'number' ? dist.maxSources : -1,
      maxUrlsPerChannel: normalizeLiveDistChannelUrlLimit(dist.maxUrlsPerChannel),
      bucketLimits: dist.bucketLimits || {},
      pinnedKeys: Array.isArray(dist.pinnedKeys) ? dist.pinnedKeys.slice() : [],
      categoryPinnedKeys: Array.isArray(dist.categoryPinnedKeys) ? dist.categoryPinnedKeys.slice() : [],
      blockedKeys: Array.isArray(dist.blockedKeys) ? dist.blockedKeys.slice() : [],
      attachToRoot: dist.attachToRoot !== false,
      attachToAuth: dist.attachToAuth !== false,
    };
    if ($('rootAttachLivesCheck')) $('rootAttachLivesCheck').checked = liveDistPolicy.attachToRoot;
    const counts = liveDistData.counts || {};
    $('liveDistCounts').textContent = liveDistCountsText(counts);
    $('liveDistMode').value = liveDistPolicy.selectionMode;
    const cm = $('liveDistCountMode'); const ci = $('liveDistCountInput');
    if (cm) cm.value = liveDistPolicy.maxSources === 0 ? 'none' : (liveDistPolicy.maxSources > 0 ? 'custom' : 'all');
    if (ci && liveDistPolicy.maxSources > 0) ci.value = String(liveDistPolicy.maxSources);
    syncLiveDistChannelUrlControls();
    toggleLiveDistMode();
    toggleLiveDistCount();
    renderLiveDistribution();
  } catch {}
}

function toggleLiveDistMode() {
  const mode = $('liveDistMode'); const isCategory = mode && mode.value === 'category';
  liveDistPolicy.selectionMode = isCategory ? 'category' : 'simple';
  const simpleWrap = $('liveDistSimpleWrap'); const catWrap = $('liveDistCategoryWrap');
  if (simpleWrap) simpleWrap.style.display = isCategory ? 'none' : 'contents';
  if ($('liveDistSimpleHint')) $('liveDistSimpleHint').style.display = isCategory ? 'none' : '';
  if (catWrap) catWrap.style.display = isCategory ? '' : 'none';
  if (isCategory) renderLiveDistBuckets();
  if (liveDistData) renderLiveDistribution();
}

function toggleLiveDistCount() {
  const select = $('liveDistCountMode'); const input = $('liveDistCountInput'); if (!select) return;
  if (input) { input.disabled = select.value !== 'custom'; input.style.display = select.value === 'custom' ? '' : 'none'; }
}

function syncLiveDistCountInput() {
  const select = $('liveDistCountMode'); const input = $('liveDistCountInput');
  if (!select || select.value !== 'custom' || !input) return;
}

function normalizeLiveDistChannelUrlLimit(value) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(parsed) && (parsed === -1 || parsed > 0) ? parsed : 15;
}

function toggleLiveDistChannelUrlCount() {
  const select = $('liveDistChannelUrlMode'); const input = $('liveDistChannelUrlCount');
  if (!select || !input) return;
  const custom = select.value === 'custom';
  input.disabled = !custom;
  input.style.display = custom ? '' : 'none';
  if (custom && !input.value) input.value = '15';
}

function syncLiveDistChannelUrlControls() {
  const select = $('liveDistChannelUrlMode'); const input = $('liveDistChannelUrlCount');
  const limit = normalizeLiveDistChannelUrlLimit(liveDistPolicy.maxUrlsPerChannel);
  if (select) select.value = limit === -1 ? 'all' : 'custom';
  if (input) input.value = limit > 0 ? String(limit) : '';
  toggleLiveDistChannelUrlCount();
}


function liveDistCategories() {
  const categories = liveDistData && liveDistData.categories ? liveDistData.categories : {};
  return Object.keys(categories);
}

function renderLiveDistBuckets() {
  const box = $('liveDistBuckets'); if (!box) return;
  const categories = liveDistData && liveDistData.categories ? liveDistData.categories : {};
  const labels = { cctv: t('liveCatCctv'), satellite: t('liveCatSatellite'), local: t('liveCatLocal'), variety: t('liveCatVariety'), special: t('liveCatSpecial'), ipv6: t('liveCatIpv6'), other: t('liveCatOther') };
  const order = ['cctv','satellite','local','variety','special','ipv6','other'];
  box.innerHTML = order.map(function(cat) {
    const info = categories[cat] || { total: 0 };
    const limit = Object.prototype.hasOwnProperty.call(liveDistPolicy.bucketLimits || {}, cat) ? liveDistPolicy.bucketLimits[cat] : -1;
    const mode = limit === 0 ? 'none' : (limit > 0 ? 'custom' : 'all');
    return '<div style="display:flex;gap:6px;align-items:center;background:var(--bg-hover);border-radius:6px;padding:6px 8px">'
      + '<span style="flex:1;font-size:0.82rem">' + escHtml(labels[cat] || cat) + ' <span style="color:var(--text-secondary);font-size:0.72rem">(' + (info.total ?? 0) + ')</span></span>'
      + '<select class="nt-input" style="width:110px" onchange="onLiveDistBucketMode(&quot;' + cat + '&quot;, this.value)">'
      + '<option value="all"' + (mode === 'all' ? ' selected' : '') + '>' + t('liveDistCountAll') + '</option>'
      + '<option value="none"' + (mode === 'none' ? ' selected' : '') + '>' + t('liveDistCountNone') + '</option>'
      + '<option value="custom"' + (mode === 'custom' ? ' selected' : '') + '>' + t('liveDistCountCustom') + '</option>'
      + '</select>'
      + '<input type="number" min="1" class="nt-input" style="width:80px;display:' + (mode === 'custom' ? '' : 'none') + '" value="' + (limit > 0 ? limit : '') + '" placeholder="' + t('liveDistBucketPh') + '" oninput="onLiveDistBucketCount(&quot;' + cat + '&quot;, this.value)">'
      + '</div>';
  }).join('');
}

function onLiveDistBucketMode(cat, mode) {
  liveDistPolicy.bucketLimits = liveDistPolicy.bucketLimits || {};
  if (mode === 'all') delete liveDistPolicy.bucketLimits[cat];
  else if (mode === 'none') liveDistPolicy.bucketLimits[cat] = 0;
  else liveDistPolicy.bucketLimits[cat] = liveDistPolicy.bucketLimits[cat] > 0 ? liveDistPolicy.bucketLimits[cat] : 10;
  renderLiveDistBuckets();
}

function onLiveDistBucketCount(cat, value) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return;
  liveDistPolicy.bucketLimits = liveDistPolicy.bucketLimits || {};
  liveDistPolicy.bucketLimits[cat] = parsed;
}

function setAllLiveDistBuckets(mode) {
  liveDistPolicy.bucketLimits = {};
  if (mode === 'none') {
    ['cctv','satellite','local','variety','special','ipv6','other'].forEach(function(cat) { liveDistPolicy.bucketLimits[cat] = 0; });
  }
  renderLiveDistBuckets();
}

function applyLiveDistRecommended() {
  const categories = (liveDistData && liveDistData.categories) || {};
  const limits = {};
  const recommended = { cctv: 6, satellite: 6, local: 3, variety: 3, special: 2, ipv6: 2, other: 3 };
  Object.keys(recommended).forEach(function(cat) {
    const total = categories[cat] ? categories[cat].total : 0;
    if (total <= 0) return;
    limits[cat] = Math.min(recommended[cat], total);
  });
  liveDistPolicy.bucketLimits = limits;
  renderLiveDistBuckets();
}

async function saveLiveDistributionPolicy() {
  const status = $('liveDistStatus');
  if (status) status.textContent = '';
  const mode = $('liveDistMode') ? $('liveDistMode').value : 'simple';
  let maxSources = -1;
  let bucketLimits = {};
  if (mode === 'simple') {
    const cm = $('liveDistCountMode'); const ci = $('liveDistCountInput');
    if (cm && cm.value === 'none') maxSources = 0;
    else if (cm && cm.value === 'custom') {
      const parsed = ci ? parseInt(ci.value, 10) : NaN;
      maxSources = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
    } else maxSources = -1;
  } else {
    bucketLimits = liveDistPolicy.bucketLimits || {};
  }
  const channelUrlMode = $('liveDistChannelUrlMode') ? $('liveDistChannelUrlMode').value : 'all';
  const channelUrlInput = $('liveDistChannelUrlCount');
  let maxUrlsPerChannel = -1;
  if (channelUrlMode === 'custom') {
    const parsed = channelUrlInput ? parseInt(channelUrlInput.value, 10) : NaN;
    maxUrlsPerChannel = Number.isFinite(parsed) && parsed >= 1 ? parsed : 15;
  }
  const body = {
    selectionMode: mode === 'category' ? 'category' : 'simple',
    maxSources,
    maxUrlsPerChannel,
    bucketLimits,
    pinnedKeys: liveDistPolicy.pinnedKeys || [],
    categoryPinnedKeys: liveDistPolicy.categoryPinnedKeys || [],
    blockedKeys: liveDistPolicy.blockedKeys || [],
    attachToRoot: $('rootAttachLivesCheck') ? !!$('rootAttachLivesCheck').checked : (liveDistPolicy.attachToRoot !== false),
    attachToAuth: liveDistPolicy.attachToAuth !== false,
  };
  try {
    const res = await auth.authFetch('/admin/live-distribution', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('save failed');
    liveDistData = await res.json();
    const dist = liveDistData.distribution || {};
    liveDistPolicy = {
      selectionMode: dist.selectionMode === 'category' ? 'category' : 'simple',
      maxSources: typeof dist.maxSources === 'number' ? dist.maxSources : -1,
      maxUrlsPerChannel: normalizeLiveDistChannelUrlLimit(dist.maxUrlsPerChannel),
      bucketLimits: dist.bucketLimits || {},
      pinnedKeys: Array.isArray(dist.pinnedKeys) ? dist.pinnedKeys.slice() : [],
      categoryPinnedKeys: Array.isArray(dist.categoryPinnedKeys) ? dist.categoryPinnedKeys.slice() : [],
      blockedKeys: Array.isArray(dist.blockedKeys) ? dist.blockedKeys.slice() : [],
      attachToRoot: dist.attachToRoot !== false,
      attachToAuth: dist.attachToAuth !== false,
    };
    const counts = liveDistData.counts || {};
    $('liveDistCounts').textContent = liveDistCountsText(counts);
    syncLiveDistChannelUrlControls();
    if (status) { status.textContent = '✓ ' + t('liveDistSaved'); setTimeout(function(){ status.textContent=''; }, 2500); }
    renderLiveDistribution();
    return true;
  } catch(e) {
    if (status) { status.textContent = '✗ ' + t('saveFailed'); }
    return false;
  }
}

function liveDistCatLabel(cat) {
  const labels = { cctv: t('liveCatCctv'), satellite: t('liveCatSatellite'), local: t('liveCatLocal'), variety: t('liveCatVariety'), special: t('liveCatSpecial'), ipv6: t('liveCatIpv6'), other: t('liveCatOther') };
  return labels[cat] || cat;
}

function renderLiveDistribution() {
  const box = $('liveDistTable'); if (!box) return;
  const entries = (liveDistData && liveDistData.entries) || [];
  if (entries.length === 0) {
    box.innerHTML = '<div style="color:var(--text-secondary);font-size:0.85rem">' + t('liveDistNoData') + '</div>';
    return;
  }
  const input = $('liveDistFilter'); const query = input ? String(input.value || '').trim().toLowerCase() : '';
  const catSel = $('liveDistCategoryFilter'); const catFilter = catSel ? catSel.value : 'all';
  const selSel = $('liveDistSelectedFilter'); const selFilter = selSel ? selSel.value : 'all';
  const globalPinned = new Set(liveDistPolicy.pinnedKeys || []);
  const categoryPinned = new Set(liveDistPolicy.categoryPinnedKeys || []);
  const pinnedOrder = new Map();
  [...globalPinned, ...categoryPinned].forEach(function(key) {
    if (!pinnedOrder.has(key)) pinnedOrder.set(key, pinnedOrder.size);
  });
  const blocked = new Set(liveDistPolicy.blockedKeys || []);
  const matched = entries.filter(function(e) {
    if (catFilter !== 'all' && (e.category || 'other') !== catFilter) return false;
    if (selFilter === 'selected' && !e.selected) return false;
    if (selFilter === 'excluded' && (e.selected || e.distributable === false)) return false;
    if (selFilter === 'invalid' && e.distributable !== false) return false;
    if (selFilter === 'pinned' && !pinnedOrder.has(e.key || e.url || '')) return false;
    if (!query) return true;
    return String(e.name || '').toLowerCase().includes(query) || String(e.url || '').toLowerCase().includes(query);
  });
  const fc = $('liveDistFilterCount');
  if (fc) fc.textContent = (query || catFilter !== 'all' || selFilter !== 'all') ? (t('sqFilterMatched') + ': ' + matched.length) : '';
  const pct = function(v) { return v == null ? '-' : Math.round(v * 100) + '%'; };
  const ms = function(v) { return v == null ? '-' : (v >= 1000 ? (v/1000).toFixed(1) + 's' : Math.round(v) + 'ms'); };
  let html = '<table style="width:100%;border-collapse:collapse;font-size:0.8rem"><thead><tr>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableRank') + '</th>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableSource') + '</th>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableKind') + '</th>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableFormat') + '</th>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableCategory') + '</th>'
    + '<th style="text-align:right;padding:4px">' + t('liveTableQuality') + '</th>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableHealth') + '</th>'
    + '<th style="text-align:right;padding:4px">' + t('liveTableChannels') + '</th>'
    + '<th style="text-align:right;padding:4px">' + t('liveTablePlayable') + '</th>'
    + '<th style="text-align:right;padding:4px">' + t('liveTableAd') + '</th>'
    + '<th style="text-align:right;padding:4px">' + t('liveTableSpeed') + '</th>'
    + '<th style="text-align:left;padding:4px">' + t('liveTableChecked') + '</th>'
    + '<th style="text-align:right;padding:4px">' + t('liveTableAction') + '</th>'
    + '</tr></thead><tbody>';
  matched.forEach(function(e) {
    const isBlocked = blocked.has(e.key);
    const isGlobalPinned = globalPinned.has(e.key);
    const isCategoryPinned = categoryPinned.has(e.key);
    const isPinned = isGlobalPinned || isCategoryPinned;
    const invalid = e.distributable === false;
    const badges = [];
    if (isGlobalPinned) badges.push('<span style="color:var(--primary)">' + t('liveStatePinnedGlobal') + '</span>');
    else if (isCategoryPinned) badges.push('<span style="color:var(--primary)">' + t('liveStatePinnedCategory') + '</span>');
    if (isBlocked) badges.push('<span style="color:var(--red)">' + t('liveStateBlocked') + '</span>');
    if (invalid) badges.push('<span style="color:var(--red)">' + t('liveStateInvalid') + '</span>');
    else if (!isBlocked && e.selected) badges.push('<span style="color:var(--green)">' + t('liveStateSelected') + '</span>');
    else badges.push('<span style="color:var(--yellow)">' + t('liveStateExcluded') + '</span>');
    const health = e.health === 'healthy' ? t('liveHealthHealthy') : t('liveHealthUnhealthy');
    const checked = e.checkedAt ? String(e.checkedAt).replace('T',' ').slice(0,16) : '-';
    let pinActions = '';
    if (isPinned) {
      pinActions = '<button class="btn btn-sm" onclick="liveDistTogglePin(&quot;' + escHtml(e.key) + '&quot;)">' + t('liveActionUnpin') + '</button> ';
    } else {
      pinActions = '<button class="btn btn-sm" onclick="liveDistTogglePin(&quot;' + escHtml(e.key) + '&quot;, &quot;global&quot;)">' + t('liveActionPinGlobal') + '</button> ';
      pinActions += '<button class="btn btn-sm" onclick="liveDistTogglePin(&quot;' + escHtml(e.key) + '&quot;, &quot;category&quot;)">' + t('liveActionPinCategory') + '</button> ';
    }
    html += '<tr style="border-bottom:1px solid var(--border)' + (invalid||isBlocked ? ';opacity:0.55' : '') + '">'
      + '<td style="padding:4px">' + (e.rank || '') + '</td>'
      + '<td style="padding:4px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(e.url) + '">' + escHtml(e.name || e.url) + ' ' + badges.join(' ') + '</td>'
      + '<td style="padding:4px">' + t(e.kind === 'manual' ? 'liveKindManual' : 'liveKindAggregated') + '</td>'
      + '<td style="padding:4px">' + escHtml((e.format || 'unknown').toUpperCase()) + '</td>'
      + '<td style="padding:4px">' + escHtml(liveDistCatLabel(e.category || 'other')) + '</td>'
      + '<td style="padding:4px;text-align:right">' + (e.qualityScore ?? 0) + '</td>'
      + '<td style="padding:4px">' + health + '</td>'
      + '<td style="padding:4px;text-align:right">' + (e.channelCount ?? '-') + '</td>'
      + '<td style="padding:4px;text-align:right">' + pct(e.playableRatio) + '</td>'
      + '<td style="padding:4px;text-align:right">' + pct(e.adRatio) + '</td>'
      + '<td style="padding:4px;text-align:right">' + ms(e.downloadMs) + '</td>'
      + '<td style="padding:4px">' + checked + '</td>'
      + '<td style="padding:4px;text-align:right;white-space:nowrap">'
      + pinActions
      + '<button class="btn btn-sm"' + (liveDistBlockSaving ? ' disabled' : '') + ' onclick="liveDistToggleBlock(&quot;' + escHtml(e.key) + '&quot;)">' + (isBlocked ? t('liveActionUnblock') : t('liveActionBlock')) + '</button> '
      + '<button class="btn btn-sm" onclick="liveDistVerify(&quot;' + escHtml(e.key) + '&quot;, this)">' + t('liveActionVerify') + '</button>'
      + '</td>'
      + '</tr>';
  });
  html += '</tbody></table>';
  box.innerHTML = html;
}

async function liveDistTogglePin(key, scope) {
  let pinned = (liveDistPolicy.pinnedKeys || []).slice();
  let categoryPinned = (liveDistPolicy.categoryPinnedKeys || []).slice();
  const isPinned = pinned.includes(key) || categoryPinned.includes(key);
  if (isPinned) {
    pinned = pinned.filter(function(k){ return k !== key; });
    categoryPinned = categoryPinned.filter(function(k){ return k !== key; });
  } else if (scope === 'category') {
    pinned = pinned.filter(function(k){ return k !== key; });
    categoryPinned.push(key);
  } else {
    categoryPinned = categoryPinned.filter(function(k){ return k !== key; });
    pinned.push(key);
  }
  liveDistPolicy.pinnedKeys = pinned;
  liveDistPolicy.categoryPinnedKeys = categoryPinned;
  await saveLiveDistributionPolicy();
}

async function liveDistVerify(key, btn) {
  const original = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = t('liveVerifyRunning'); }
  try {
    const res = await auth.authFetch('/admin/live-verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key }) });
    const d = await res.json().catch(function(){ return {}; });
    if (!res.ok) throw new Error('verify failed');
    if (btn) btn.textContent = (d.state === 'valid' ? '✓' : '✗') + ' ' + (d.state || '');
    await loadLiveDistribution();
  } catch(e) {
    if (btn) btn.textContent = t('liveVerifyFailed');
  } finally {
    if (btn) { setTimeout(function(){ btn.disabled = false; btn.textContent = original; }, 1500); }
  }
}

async function liveDistToggleBlock(key) {
  if (liveDistBlockSaving) return;
  liveDistBlockSaving = true;
  const previous = (liveDistPolicy.blockedKeys || []).slice();
  try {
    const blocked = previous.slice();
    const idx = blocked.indexOf(key);
    if (idx >= 0) blocked.splice(idx, 1); else blocked.push(key);
    liveDistPolicy.blockedKeys = blocked;
    renderLiveDistribution();
    if (!await saveLiveDistributionPolicy()) {
      liveDistPolicy.blockedKeys = previous;
      await loadLiveDistribution();
    }
  } finally {
    liveDistBlockSaving = false;
    renderLiveDistribution();
  }
}

// ─── 合并报告 ───────────
async function loadLiveMergeReport() {
  const box = $('liveMergeReport'); if (!box) return;
  try {
    const res = await auth.authFetch('/admin/live-merge-report');
    if (!res.ok) { box.textContent = t('liveMergeReportEmpty'); return; }
    const d = await res.json();
    if (!d || !d.updatedAt) { box.textContent = t('liveMergeReportEmpty'); return; }
    const parts = [
      t('lastUpdate') + String(d.updatedAt).replace('T',' ').slice(0,19),
      t('liveMergeSources') + ' ' + (d.sources ?? d.candidates ?? 0),
      t('liveMergeAccepted') + ' ' + (d.sourcesAccepted ?? 0),
      t('liveMergeQualityPool') + ' ' + (d.qualityPool ?? 0),
      t('liveMergeGroups') + ' ' + (d.groups ?? 0),
      t('liveMergeChannels') + ' ' + (d.channels ?? 0),
      t('liveMergeUrls') + ' ' + (d.urls ?? 0),
      t('liveMergeCacheHits') + ' ' + (d.cacheHits ?? 0),
      t('liveMergeCacheMisses') + ' ' + (d.cacheMisses ?? 0),
      t('liveMergeFailed') + ' ' + (d.sourcesFailed ?? 0),
    ];
    box.textContent = parts.join(' · ');
  } catch { box.textContent = t('liveMergeReportEmpty'); }
}

// ─── 智能 Base URL ──────────
async function loadSmartBaseUrl() {
  try {
    const r = await auth.authFetch('/admin/smart-base-url');
    const d = await r.json();
    $('smartBaseUrlCheck').checked = d.enabled;
  } catch {}
}
async function saveSmartBaseUrl() {
  const enabled = $('smartBaseUrlCheck').checked;
  await auth.authFetch('/admin/smart-base-url', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({enabled}) });
  $('smartBaseUrlStatus').textContent = '✓';
  setTimeout(() => $('smartBaseUrlStatus').textContent = '', 2000);
}

// ─── 验活深度 ────────────────
async function loadProbeDepth() {
  try {
    const r = await auth.authFetch('/admin/site-probe-depth');
    const d = await r.json();
    $('probeDepthSelect').value = d.depth || 'deep';
  } catch {}
}
async function saveProbeDepth() {
  const depth = $('probeDepthSelect').value;
  await auth.authFetch('/admin/site-probe-depth', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({depth}) });
  $('probeDepthStatus').textContent = '✓';
  setTimeout(() => $('probeDepthStatus').textContent = '', 2000);
}

// ─── 自动清理 ────────────────
async function loadAutoClean() {
  try {
    const r = await auth.authFetch('/admin/site-auto-clean');
    const d = await r.json();
    $('autoCleanCheck').checked = d.enabled;
  } catch {}
}
async function saveAutoClean() {
  const enabled = $('autoCleanCheck').checked;
  await auth.authFetch('/admin/site-auto-clean', { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({enabled}) });
  $('autoCleanStatus').textContent = '✓';
  setTimeout(() => $('autoCleanStatus').textContent = '', 2000);
}

// ─── Init shell (data loads on tab activation) ───────
applyTheme(getTheme());
initThemeDropdown();
loadBgFromServer();
loadVersion();
applyLang(translations, getLang());
</script>
</body>
</html>`;
