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

  let isSavingGoal = false;
  let isSavingLog = false;

  function formatTodayLocal() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatNowHHMM() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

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

  function syncTimeUnknownUI() {
    const unknown = Boolean(isTimeUnknownInput && isTimeUnknownInput.checked);
    if (timedInputArea) timedInputArea.hidden = unknown;
    if (unknownDurationArea) unknownDurationArea.hidden = !unknown;
  }

  async function loadDashboard() {
    try {
      const res = await fetch('/api/sleep/dashboard');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error?.message || '初期データの取得に失敗しました。');
      }
      renderGoal(data.goal);
      if (statusEl) {
        statusEl.textContent = '接続OK（目標設定機能 利用可能）';
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '初期データの取得に失敗しました。');
      if (statusEl) {
        statusEl.textContent = '読み込みエラーが発生しました';
      }
    }
  }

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
        setInfo('目標睡眠スケジュールを保存しました。');
      } catch (err) {
        setError(err instanceof Error ? err.message : '目標の保存に失敗しました。');
      } finally {
        isSavingGoal = false;
        if (goalSaveBtn) goalSaveBtn.disabled = false;
      }
    });
  }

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
        const res = await fetch('/api/sleep/logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data?.error?.message || '睡眠記録の登録に失敗しました。');
        }

        const achievedText =
          data.log.isAchieved === null
            ? '判定対象外'
            : data.log.isAchieved
              ? '目標達成'
              : '未達成';
        setInfo(
          `睡眠記録を登録しました（${data.log.sleepDate}：夜間 ${formatDuration(data.log.durationMinutes)} ／ 昼寝 ${data.log.napMinutes}分 ／ ${achievedText}）`
        );
        if (memoInput) memoInput.value = '';
      } catch (err) {
        setError(err instanceof Error ? err.message : '睡眠記録の登録に失敗しました。');
      } finally {
        isSavingLog = false;
        if (logSaveBtn) logSaveBtn.disabled = false;
      }
    });
  }

  loadDashboard();
})();