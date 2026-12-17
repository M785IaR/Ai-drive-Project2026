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

  let isSavingGoal = false;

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
        logFormLockNoteEl.textContent =
          '※ 先に目標の就寝・起床時刻を設定してください（記録フォームは TASK-SLEEP-005 で実装します）。';
      }
      return;
    }

    if (goalUnsetBannerEl) goalUnsetBannerEl.hidden = true;
    if (goalCurrentDisplayEl) {
      goalCurrentDisplayEl.textContent =
        `現在の目標：就寝 ${goal.targetBedtime} ／ 起床 ${goal.targetWakeupTime}`;
    }
    if (targetBedtimeInput) targetBedtimeInput.value = goal.targetBedtime;
    if (targetWakeupTimeInput) targetWakeupTimeInput.value = goal.targetWakeupTime;
    if (logFormLockNoteEl) {
      logFormLockNoteEl.textContent =
        '※ 目標設定済みです。睡眠記録の登録フォームは TASK-SLEEP-005 で実装します。';
    }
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

  loadDashboard();
})();