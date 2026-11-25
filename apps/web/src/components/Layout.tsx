import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { Logo } from './Logo';

export function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  if (!user) {
    return (
      <div className="nav-auth">
        <Link className="btn btn-ghost btn-small" to="/login">
          Log in
        </Link>
        <Link className="btn btn-primary btn-small" to="/signup">
          Join Fabric
        </Link>
      </div>
    );
  }
  return (
    <div
      className="user-menu"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <button className="user-button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="avatar" aria-hidden="true">
          {user.displayName.slice(0, 1).toUpperCase()}
        </span>
        <span className="user-name">{user.displayName}</span>
      </button>
      {open && (
        <div className="menu" role="menu">
          <Link role="menuitem" to="/mystuff" onClick={() => setOpen(false)}>
            My Stuff
          </Link>
          <Link role="menuitem" to="/classes" onClick={() => setOpen(false)}>
            {user.role === 'teacher' ? 'My Classes' : 'Classes'}
          </Link>
          <Link role="menuitem" to={`/users/${user.username}`} onClick={() => setOpen(false)}>
            Profile
          </Link>
          <Link role="menuitem" to="/settings" onClick={() => setOpen(false)}>
            Settings
          </Link>
          <button
            role="menuitem"
            onClick={async () => {
              setOpen(false);
              await logout();
              navigate('/');
            }}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

export function NavBar() {
  return (
    <header className="navbar">
      <Link to="/" className="nav-home" aria-label="Fabric home">
        <Logo />
      </Link>
      <nav className="nav-links">
        <NavLink to="/editor">Create</NavLink>
        <NavLink to="/tutorials">Tutorials</NavLink>
        <NavLink to="/explore">Explore</NavLink>
        <NavLink to="/hardware">Hardware</NavLink>
      </nav>
      <div className="nav-spacer" />
      <UserMenu />
    </header>
  );
}

export function Layout() {
  return (
    <div className="page-shell">
      <NavBar />
      <main className="page">
        <Outlet />
      </main>
      <footer className="footer">
        <span>Fabric turns blocks into real hardware.</span>
        <a href="https://github.com/devnmoor/fabric" target="_blank" rel="noreferrer">
          Source code
        </a>
      </footer>
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div className="note note-error" role="alert">
      {message}
    </div>
  );
}
