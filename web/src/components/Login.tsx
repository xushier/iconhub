import { useState } from 'react';
import { api } from '../api';
import { Button, Icon } from '../ui';

export default function Login({
  defaultCredentials,
  onSuccess,
}: {
  defaultCredentials: boolean;
  onSuccess: (username: string) => void;
}) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (loading) return;
    if (!username.trim() || !password) {
      setError('请输入用户名和密码');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await api.login(username.trim(), password);
      onSuccess(result.username);
    } catch (err) {
      setError((err as Error).message || '登录失败');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <div className="login-brand">
          <div className="brand-mark brand-mark-lg">
            <Icon name="grid" size={26} strokeWidth={2} />
          </div>
          <div>
            <h1>iCon Studio</h1>
            <p>图标生成与发布工作台</p>
          </div>
        </div>
        <label className="stack-field">
          <span>用户名</span>
          <input
            autoFocus
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="admin"
            autoComplete="username"
            spellCheck={false}
          />
        </label>
        <label className="stack-field">
          <span>密码</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="请输入密码"
            autoComplete="current-password"
          />
        </label>
        {error ? (
          <div className="login-error">
            <Icon name="warning" size={14} />
            {error}
          </div>
        ) : null}
        <Button variant="primary" size="lg" type="submit" icon="lock" loading={loading}>
          登录
        </Button>
        {defaultCredentials ? (
          <p className="login-hint">默认账号 admin / admin，可通过 AUTH_USERNAME、AUTH_PASSWORD 环境变量修改</p>
        ) : null}
      </form>
    </div>
  );
}
