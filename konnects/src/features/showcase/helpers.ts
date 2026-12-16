import { useNavigate } from 'react-router';

/** Go back within the app if there is somewhere to go back to, otherwise to `fallback`. */
export function useBack(fallback = '/showcase') {
  const navigate = useNavigate();
  return () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  };
}

export const formatDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(d) : null;
