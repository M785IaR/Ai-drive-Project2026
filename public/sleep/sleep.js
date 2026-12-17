(() => {
  'use strict';

  const statusEl = document.getElementById('sleep-status');
  const errorEl = document.getElementById('sleep-error');
  const infoEl = document.getElementById('sleep-info');

  const goalUnsetBannerEl = document.getElementById('goal-unset-banner');
  const goalCurrentDisplayEl = document.getElementById('goal-current-display');
  const goalForm = document.getElementById('goal-form');
  const targetBedtimeInput = document.getElementById('target-bedtime');
  const targetWakeupTimeInput = document.getElementById('target-wakeup-time');
  const goalSaveBtn = document.getElementById('goal-save-btn');
  const logFormLockNoteEl = document.getElementById('log-form-lock-note');

  const logForm = document.getElementById('log-form');
  const sleepDateInput = document.getElementById('sleep-date');
  const satisfactionInput = document.getElementById('satisfaction');
  const isTimeUnknownInput = document.getElementById('is-time-unknown');
  const timedInputArea = document.getElementById('timed-input-area');
  const unknownDurationArea = document.getElementById('unknown-duration-area');
  const bedtimeInput = document.getElementById('bedtime');
  const wakeupTimeInput = document.getElementById('wakeup-time');
  const setBedtimeNowBtn = document.getElementById('set-bedtime-now');
  const setWakeupNowBtn = document.getElementById('set-wakeup-now');
  const unknownHoursInput = document.getElementById('unknown-hours');
  const unknownMinutesInput = document.getElementById('unknown-minutes');
  const napMinutesInput = document.getElementById('nap-minutes');
  const memoInput = document.getElementById('memo');
  const logSaveBtn = document.getElementById('log-save-btn');
  const logCancelBtn = document.getElementById('log-cancel-btn');

  const logsEmptyEl = document.getElementById('logs-empty');
  const logsTableWrapEl = document.getElementById('logs-table-wrap');
  const logsTbodyEl = document.getElementById('logs-tbody');

  const summaryPeriodEl = document.getElementById('summary-period');
  const summaryAvgSleepEl = document.getElementById('summary-avg-sleep');
  const summaryRecordedDaysEl = document.getElementById('summary-recorded-days');
  const summaryAchievementRateEl = document.getElementById('summary-achievement-rate');
  const summaryStreakDaysEl = document.getElementById('summary-streak-days');

  let isSavingGoal = false;
  let isSavingLog = false;
  let editingLogId = null;
  let pendingDeleteId = null;

  /**
   * ブラウザのローカル日付を YYYY-MM-DD 形式で返す
   */
  function formatTodayLocal() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * ブラウザの現在時刻を HH:MM 形式で返す
   */
  function formatNowHHMM() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  /**
   * 分数を「○時間○分」形式に整形する
   */
  function formatDuration(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}時間${String(m).padStart(2, '0')}分`;
  }

  function setError(message) {
    if (!errorEl) return;
    if (message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    } else {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
  }

  function setInfo(message) {
    if (!infoEl) return;
    if (message) {
      infoEl.textContent = message;
      infoEl.hidden = false;
    } else {
      infoEl.textContent = '';
      infoEl.hidden = true;
    }
  }

  /**
   * 週間サマリーカード（平均睡眠時間・達成率・連続達成日数）を描画する
   */
  function renderSummary(summary) {
    if (!summary) return;
    if (summaryPeriodEl && summary.weekStart && summary.weekEnd) {
      summaryPeriodEl.textContent = `対象期間：${summary.weekStart}（日）〜 ${summary.weekEnd}（土）`;
    }
    if (summaryAvgSleepEl) {
      summaryAvgSleepEl.textContent =
        summary.avgSleepMinutes === null ? '--時間--分' : formatDuration(summary.avgSleepMinutes);
    }
    if (summaryRecordedDaysEl) {
      summaryRecordedDaysEl.textContent = `記録 ${summary.recordedDays ?? 0} 日`;
    }
    if (summaryAchievementRateEl) {
      summaryAchievementRateEl.textContent =
        summary.achievementRate === null ? '--%' : `${summary.achievementRate}%`;
    }
    if (summaryStreakDaysEl) {
      summaryStreakDaysEl.textContent = `${summary.streakDays ?? 0}日`;
    }
  }

  /**
   * 目標設定の表示と、未設定時の記録フォームロックを制御する
   */
  function renderGoal(goal) {
    if (!goal) {
      if (goalUnsetBannerEl) goalUnsetBannerEl.hidden = false;
      if (goalCurrentDisplayEl) goalCurrentDisplayEl.textContent = '現在の目標：未設定';
      if (logFormLockNoteEl) {
        logFormLockNoteEl.hidden = false;
        logFormLockNoteEl.textContent =
          '※ 先に目標の就寝・起床時刻を設定してください。';
      }
      if (logForm) logForm.hidden = true;
      return;
    }

    if (goalUnsetBannerEl) goalUnsetBannerEl.hidden = true;
    if (goalCurrentDisplayEl) {
      goalCurrentDisplayEl.textContent =
        `現在の目標：就寝 ${goal.targetBedtime} ／ 起床 ${goal.targetWakeupTime}`;
    }
    if (targetBedtimeInput) targetBedtimeInput.value = goal.targetBedtime;
    if (targetWakeupTimeInput) targetWakeupTimeInput.value = goal.targetWakeupTime;
    if (logFormLockNoteEl) logFormLockNoteEl.hidden = true;
    if (logForm) logForm.hidden = false;
  }

  /**
   * 時刻不明チェックボックスの状態に応じて入力欄を切り替える
   */
  function syncTimeUnknownUI() {
    const unknown = Boolean(isTimeUnknownInput && isTimeUnknownInput.checked);
    if (timedInputArea) timedInputArea.hidden = unknown;
    if (unknownDurationArea) unknownDurationArea.hidden = !unknown;
  }

  /**
   * 編集モードを終了し、フォームを新規登録用の初期値へ戻す
   */
  function exitEditMode() {
    editingLogId = null;
    if (logSaveBtn) logSaveBtn.textContent = '睡眠記録を登録する';
    if (logCancelBtn) logCancelBtn.hidden = true;
    if (sleepDateInput) sleepDateInput.value = formatTodayLocal();
    if (isTimeUnknownInput) isTimeUnknownInput.checked = false;
    if (bedtimeInput) bedtimeInput.value = '23:30';
    if (wakeupTimeInput) wakeupTimeInput.value = '06:30';
    if (unknownHoursInput) unknownHoursInput.value = '7';
    if (unknownMinutesInput) unknownMinutesInput.value = '0';
    if (napMinutesInput) napMinutesInput.value = '0';
    if (satisfactionInput) satisfactionInput.value = '3';
    if (memoInput) memoInput.value = '';
    syncTimeUnknownUI();
  }

  /**
   * 指定された睡眠ログをフォームへ読み込み、編集モードへ切り替える
   */
  function enterEditMode(log) {
    editingLogId = log.id;
    pendingDeleteId = null;
    setError('');
    setInfo(`${log.sleepDate} の記録を編集中です。内容を変更して「変更を保存する」を押してください。`);

    if (sleepDateInput) sleepDateInput.value = log.sleepDate;
    if (satisfactionInput) satisfactionInput.value = String(log.satisfaction);
    if (napMinutesInput) napMinutesInput.value = String(log.napMinutes);
    if (memoInput) memoInput.value = log.memo || '';

    if (isTimeUnknownInput) isTimeUnknownInput.checked = Boolean(log.isTimeUnknown);
    if (log.isTimeUnknown) {
      if (unknownHoursInput) unknownHoursInput.value = String(Math.floor(log.durationMinutes / 60));
      if (unknownMinutesInput) unknownMinutesInput.value = String(log.durationMinutes % 60);
    } else {
      if (bedtimeInput && log.bedtime) bedtimeInput.value = log.bedtime;
      if (wakeupTimeInput && log.wakeupTime) wakeupTimeInput.value = log.wakeupTime;
    }
    syncTimeUnknownUI();

    if (logSaveBtn) logSaveBtn.textContent = '変更を保存する';
    if (logCancelBtn) logCancelBtn.hidden = false;
    if (logForm) logForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /**
   * 睡眠ログをサーバーから削除し、一覧を再描画する
   */
  async function executeDeleteLog(id) {
    setError('');
    setInfo('');
    try {
      const res = await fetch(`/api/sleep/logs/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error?.message || '削除に失敗しました。');
      }
      pendingDeleteId = null;
      if (editingLogId === id) {
        exitEditMode();
      }
      renderLogs(data.logs || []);
      renderSummary(data.summary);
      setInfo('睡眠記録を削除しました。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました。');
    }
  }

  /**
   * 睡眠ログ一覧テーブルを textContent のみで安全に描画する（XSS対策）
   */
  function renderLogs(logs) {
    if (!logsEmptyEl || !logsTableWrapEl || !logsTbodyEl) return;
    logsTbodyEl.textContent = '';

    const list = Array.isArray(logs) ? logs : [];
    if (list.length === 0) {
      logsEmptyEl.hidden = false;
      logsTableWrapEl.hidden = true;
      return;
    }

    logsEmptyEl.hidden = true;
    logsTableWrapEl.hidden = false;

    for (const log of list) {
      const tr = document.createElement('tr');

      const tdDate = document.createElement('td');
      tdDate.textContent = log.sleepDate;

      const tdTime = document.createElement('td');
      tdTime.textContent = log.isTimeUnknown
        ? '時刻不明'
        : `${log.bedtime} 〜 ${log.wakeupTime}`;

      const tdDuration = document.createElement('td');
      tdDuration.textContent = `夜間 ${formatDuration(log.durationMinutes)} ／ 昼寝 ${log.napMinutes}分`;

      const tdAchieved = document.createElement('td');
      const badge = document.createElement('span');
      if (log.isAchieved === null) {
        badge.className = 'sleep-badge sleep-badge-na';
        badge.textContent = '判定対象外';
      } else if (log.isAchieved) {
        badge.className = 'sleep-badge sleep-badge-ok';
        badge.textContent = '達成';
      } else {
        badge.className = 'sleep-badge sleep-badge-ng';
        badge.textContent = '未達成';
      }
      tdAchieved.appendChild(badge);

      const tdSat = document.createElement('td');
      tdSat.textContent = `${log.satisfaction} / 5`;

      const tdMemo = document.createElement('td');
      tdMemo.textContent = log.memo || '-';

      const tdActions = document.createElement('td');
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'sleep-row-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'sleep-btn sleep-btn-secondary sleep-btn-sm';
      editBtn.textContent = '編集';
      editBtn.addEventListener('click', () => enterEditMode(log));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'sleep-btn sleep-btn-danger sleep-btn-sm';
      deleteBtn.textContent = pendingDeleteId === log.id ? '本当に削除' : '削除';
      deleteBtn.addEventListener('click', () => {
        if (pendingDeleteId === log.id) {
          executeDeleteLog(log.id);
        } else {
          pendingDeleteId = log.id;
          renderLogs(list);
          setInfo(`${log.sleepDate} の記録を削除するには、もう一度「本当に削除」ボタンを押してください。`);
        }
      });

      actionsWrap.appendChild(editBtn);
      actionsWrap.appendChild(deleteBtn);
      tdActions.appendChild(actionsWrap);

      tr.appendChild(tdDate);
      tr.appendChild(tdTime);
      tr.appendChild(tdDuration);
      tr.appendChild(tdAchieved);
      tr.appendChild(tdSat);
      tr.appendChild(tdMemo);
      tr.appendChild(tdActions);
      logsTbodyEl.appendChild(tr);
    }
  }

  /**
   * ダッシュボードの初期データ（目標・週間サマリー・記録一覧）を取得して描画する
   */
  async function loadDashboard() {
    try {
      const res = await fetch('/api/sleep/dashboard');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error?.message || '初期データの取得に失敗しました。');
      }
      renderGoal(data.goal);
      renderSummary(data.summary);
      renderLogs(data.logs || []);
      if (statusEl) {
        statusEl.textContent = '接続OK（目標設定・週間サマリー・記録CRUD 利用可能）';
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '初期データの取得に失敗しました。');
      if (statusEl) {
        statusEl.textContent = '読み込みエラーが発生しました';
      }
    }
  }

  // 目標保存フォーム送信
  if (goalForm) {
    goalForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSavingGoal || !targetBedtimeInput || !targetWakeupTimeInput) return;

      setError('');
      setInfo('');

      const targetBedtime = targetBedtimeInput.value.trim();
      const targetWakeupTime = targetWakeupTimeInput.value.trim();

      if (!targetBedtime || !targetWakeupTime) {
        setError('目標就寝時刻と目標起床時刻を両方入力してください。');
        return;
      }

      if (targetBedtime === targetWakeupTime) {
        setError('目標就寝時刻と目標起床時刻は異なる時刻を設定してください。');
        return;
      }

      isSavingGoal = true;
      if (goalSaveBtn) goalSaveBtn.disabled = true;

      try {
        const res = await fetch('/api/sleep/goal', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetBedtime, targetWakeupTime }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data?.error?.message || '目標の保存に失敗しました。');
        }

        renderGoal(data.goal);
        renderSummary(data.summary);
        renderLogs(data.logs || []);
        setInfo('目標睡眠スケジュールを保存しました。');
      } catch (err) {
        setError(err instanceof Error ? err.message : '目標の保存に失敗しました。');
      } finally {
        isSavingGoal = false;
        if (goalSaveBtn) goalSaveBtn.disabled = false;
      }
    });
  }

  // 編集キャンセルボタン
  if (logCancelBtn) {
    logCancelBtn.addEventListener('click', () => {
      setError('');
      setInfo('');
      exitEditMode();
    });
  }

  // 対象日付の初期値を当日ローカル日付に設定
  if (sleepDateInput && !sleepDateInput.value) {
    sleepDateInput.value = formatTodayLocal();
  }

  if (isTimeUnknownInput) {
    isTimeUnknownInput.addEventListener('change', syncTimeUnknownUI);
  }

  if (setBedtimeNowBtn && bedtimeInput) {
    setBedtimeNowBtn.addEventListener('click', () => {
      bedtimeInput.value = formatNowHHMM();
    });
  }

  if (setWakeupNowBtn && wakeupTimeInput) {
    setWakeupNowBtn.addEventListener('click', () => {
      wakeupTimeInput.value = formatNowHHMM();
    });
  }

  // クイック時刻選択ボタン
  document.querySelectorAll('.js-quick-time').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target');
      const timeVal = btn.getAttribute('data-time');
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (targetEl && timeVal) {
        targetEl.value = timeVal;
      }
    });
  });

  // 睡眠記録登録・更新フォーム送信
  if (logForm) {
    logForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSavingLog) return;

      setError('');
      setInfo('');

      const isTimeUnknown = Boolean(isTimeUnknownInput && isTimeUnknownInput.checked);
      const sleepDate = sleepDateInput ? sleepDateInput.value.trim() : '';
      const satisfaction = satisfactionInput ? Number(satisfactionInput.value) : 3;
      const napRaw = napMinutesInput ? napMinutesInput.value.trim() : '';
      const napMinutes = napRaw === '' ? 0 : Number(napRaw);
      const memo = memoInput ? memoInput.value.trim() : '';

      const payload = {
        sleepDate,
        isTimeUnknown,
        satisfaction,
        napMinutes,
        memo,
      };

      if (isTimeUnknown) {
        const h = unknownHoursInput ? Number(unknownHoursInput.value) : 0;
        const m = unknownMinutesInput ? Number(unknownMinutesInput.value) : 0;
        payload.durationMinutes = h * 60 + m;
        payload.bedtime = null;
        payload.wakeupTime = null;
      } else {
        payload.bedtime = bedtimeInput ? bedtimeInput.value.trim() : '';
        payload.wakeupTime = wakeupTimeInput ? wakeupTimeInput.value.trim() : '';
      }

      isSavingLog = true;
      if (logSaveBtn) logSaveBtn.disabled = true;

      try {
        const isEdit = editingLogId !== null;
        const url = isEdit ? `/api/sleep/logs/${editingLogId}` : '/api/sleep/logs';
        const method = isEdit ? 'PUT' : 'POST';

        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data?.error?.message || '睡眠記録の保存に失敗しました。');
        }

        const achievedText =
          data.log.isAchieved === null
            ? '判定対象外'
            : data.log.isAchieved
              ? '目標達成'
              : '未達成';
        renderSummary(data.summary);
        renderLogs(data.logs || []);
        if (isEdit) {
          exitEditMode();
          setInfo(
            `睡眠記録を更新しました（${data.log.sleepDate}：夜間 ${formatDuration(data.log.durationMinutes)} ／ 昼寝 ${data.log.napMinutes}分 ／ ${achievedText}）`
          );
        } else {
          setInfo(
            `睡眠記録を登録しました（${data.log.sleepDate}：夜間 ${formatDuration(data.log.durationMinutes)} ／ 昼寝 ${data.log.napMinutes}分 ／ ${achievedText}）`
          );
          if (memoInput) memoInput.value = '';
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '睡眠記録の保存に失敗しました。');
      } finally {
        isSavingLog = false;
        if (logSaveBtn) logSaveBtn.disabled = false;
      }
    });
  }

  loadDashboard();
})();