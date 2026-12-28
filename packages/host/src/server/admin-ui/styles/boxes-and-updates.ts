export const ADMIN_STYLES_BOXES_UPDATES = `
/* ==================== MULTI-BOX REGISTRY & INSTABOX ==================== */
.box-reg-list {
  display: flex;
  flex-direction: column;
}

.box-reg-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.box-reg-item:last-child {
  border-bottom: none;
}

.box-reg-main {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  min-width: 0;
  flex: 1;
}

.box-reg-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.box-reg-meta {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 3px;
  word-break: break-all;
}

.box-reg-err {
  font-size: 11.5px;
  color: var(--danger);
  margin-top: 3px;
}

.box-reg-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.instabox-adv-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface-2);
  color: var(--text-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.instabox-adv-toggle:hover {
  color: var(--text-primary);
  border-color: var(--border);
}

.instabox-adv-panel {
  margin-top: 10px;
  padding: 14px;
  border-radius: 12px;
  background: var(--bg-surface-2);
  border: 1px solid var(--border-subtle);
}

.box-bind-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.box-bind-row:last-child {
  border-bottom: none;
}

.box-policy-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

@media (max-width: 720px) {
  .box-reg-item,
  .box-bind-row {
    flex-direction: column;
    align-items: stretch;
  }
  .box-reg-actions {
    justify-content: flex-start;
  }
  .magpie-quota-grid {
    grid-template-columns: 1fr;
  }
  .mq-sub-grid,
  .mq-catalog-grid,
  .mq-connected-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .mq-section-row {
    grid-template-columns: 1fr;
    gap: 5px;
  }
  .bot-route-controls {
    flex-wrap: wrap;
  }
}

.hero-meta-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.hero-meta-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface-2);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.hero-meta-pill:hover,
.hero-meta-pill.active {
  border-color: rgba(99, 102, 241, 0.45);
  background: rgba(99, 102, 241, 0.1);
  color: var(--text-primary);
}

.hero-meta-pill.is-free {
  border-color: rgba(16, 185, 129, 0.35);
  background: rgba(16, 185, 129, 0.1);
  color: #059669;
}

.hero-meta-pill .pill-src {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg-card);
  color: var(--text-muted);
  border: 1px solid var(--border-subtle);
}

.hero-quick-editor {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--bg-surface-2);
  border: 1px solid var(--border-subtle);
}

.hero-quick-tabs {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 999px;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
}

.hero-quick-tab {
  height: 24px;
  padding: 0 11px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.hero-quick-tab.active {
  background: var(--text-primary);
  color: var(--bg-card);
}

.mq-chip-price {
  font-size: 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 0 4px;
  border-radius: 5px;
  color: var(--text-muted);
  background: rgba(100, 116, 139, 0.08);
  white-space: nowrap;
}

.route-tune-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface-2);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  cursor: pointer;
  flex-shrink: 0;
}

.route-tune-pill:hover {
  border-color: rgba(99, 102, 241, 0.45);
  color: var(--text-primary);
  background: rgba(99, 102, 241, 0.08);
}

.mq-billing-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}

.mq-billing-table th {
  text-align: left;
  padding: 6px 8px;
  font-weight: 600;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-subtle);
}

.mq-billing-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-subtle);
  vertical-align: middle;
}

.mq-billing-table tr:last-child td {
  border-bottom: none;
}

.kpi-grid-5 {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 14px;
}

@media (max-width: 980px) {
  .kpi-grid-5 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* Per-Bot Fallback Chain */
.bot-route-block {
  padding: 12px 18px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bot-route-block:last-child {
  border-bottom: none;
}

.bot-route-primary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: nowrap;
}

.bot-fb-list {
  margin-left: 42px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--bg-surface-2);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.bot-fb-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}

.route-step-badge.is-bot-fb {
  min-width: 52px;
  text-align: center;
  font-size: 11px;
  padding: 3px 7px;
}

.bot-fb-move-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.bot-fb-move-btn {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bot-fb-move-btn:hover:not(:disabled) {
  color: var(--text-primary);
  border-color: var(--border);
  background: var(--bg-paper);
}

.bot-fb-move-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

/* Top-Left Update Pill & Changelog Modal */
.sidebar-top-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sb-update-pill {
  margin: 0 14px 4px;
  padding: 7px 11px;
  border-radius: 11px;
  border: 1px solid rgba(37, 99, 235, 0.28);
  background: linear-gradient(135deg, rgba(37, 99, 235, 0.10), rgba(6, 182, 212, 0.10));
  color: var(--blue-accent);
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  text-align: left;
  transition: transform 120ms ease, background 140ms ease, border-color 140ms ease;
}

.sb-update-pill:hover {
  border-color: rgba(37, 99, 235, 0.5);
  background: linear-gradient(135deg, rgba(37, 99, 235, 0.16), rgba(6, 182, 212, 0.16));
  transform: translateY(-1px);
}

.sb-update-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--blue-accent);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.22);
  flex-shrink: 0;
  animation: sbUpdPulse 2s ease-in-out infinite;
}

@keyframes sbUpdPulse {
  0%, 100% { box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.22); }
  50% { box-shadow: 0 0 0 5px rgba(37, 99, 235, 0.06); }
}

.mobile-update-btn {
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid rgba(37, 99, 235, 0.35);
  background: var(--info-bg);
  color: var(--blue-accent);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.upd-section-card {
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--bg-surface-2);
  padding: 14px 16px;
  margin-bottom: 12px;
}

.upd-section-card:last-child {
  margin-bottom: 0;
}

.upd-changelog-box {
  margin-top: 10px;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  max-height: 210px;
  overflow-y: auto;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text-primary);
}

.upd-changelog-box h4 {
  margin: 8px 0 4px;
  font-size: 12.5px;
  font-weight: 700;
}

.upd-changelog-box h4:first-child {
  margin-top: 0;
}

.upd-changelog-box ul {
  margin: 4px 0 8px 18px;
  padding: 0;
}

.upd-changelog-box li {
  margin: 2px 0;
}

.upd-changelog-box code {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--bg-surface-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
}

.upd-steps-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 14px 0 6px;
}

.upd-step-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  font-size: 13px;
  color: var(--text-secondary);
}

.upd-step-row.is-active {
  color: var(--text-primary);
  border-color: rgba(37, 99, 235, 0.45);
  background: var(--info-bg);
  font-weight: 600;
}

.upd-step-row.is-done {
  color: var(--success);
  border-color: rgba(22, 163, 74, 0.25);
}

.upd-step-dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--border);
  flex-shrink: 0;
}

.upd-step-row.is-active .upd-step-dot {
  background: var(--blue-accent);
  animation: sbUpdPulse 1.4s ease-in-out infinite;
}

.upd-step-row.is-done .upd-step-dot {
  background: var(--success);
}

.upd-hero-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

@media (max-width: 820px) {
  .upd-hero-grid {
    grid-template-columns: 1fr;
  }
  .bot-route-primary {
    flex-wrap: wrap;
  }
  .bot-fb-list {
    margin-left: 0;
  }
  .bot-fb-row {
    flex-wrap: wrap;
  }
}
`;
