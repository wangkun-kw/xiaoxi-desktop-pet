'use strict';

(() => {
  const button = document.getElementById('checkUpdatesBtn');
  const status = document.getElementById('updateStatus');
  const api = window.settingsApi;
  if (!button || !status) return;

  function render(value) {
    if (!value) return;
    const state = value.state || 'idle';
    status.dataset.state = state;
    status.textContent = value.message || '尚未检查更新';
    const busy = state === 'checking' || state === 'downloading' || state === 'installing';
    button.disabled = busy;
    button.classList.toggle('is-busy', busy);
    button.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  if (!api || typeof api.checkForUpdates !== 'function') {
    button.disabled = true;
    status.dataset.state = 'error';
    status.textContent = '当前版本不支持应用内更新，请下载最新安装包。';
    return;
  }

  if (typeof api.onUpdateStatus === 'function') {
    api.onUpdateStatus(render);
  }

  if (typeof api.getUpdateStatus === 'function') {
    api.getUpdateStatus().then(render).catch(() => {});
  }

  button.addEventListener('click', async () => {
    render({ state: 'checking', message: '正在检查最新版本…' });
    try {
      const result = await api.checkForUpdates();
      if (result) render(result);
    } catch (error) {
      render({
        state: 'error',
        message: `检查更新失败：${error && error.message ? error.message : '请稍后重试'}`,
      });
    } finally {
      if (status.dataset.state !== 'checking' && status.dataset.state !== 'downloading' && status.dataset.state !== 'installing') {
        button.disabled = false;
        button.classList.remove('is-busy');
        button.setAttribute('aria-busy', 'false');
      }
    }
  });
})();
