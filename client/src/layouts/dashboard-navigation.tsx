import { Menu, type MenuProps } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

type NavigationBase = { key: string; label: string; icon?: ReactNode };
export type NavigationItem = NavigationBase &
  ({ children: NavigationItem[] } | { children?: never });

function readOpenGroups(storageKey: string, items: NavigationItem[]): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const allowed = new Set(items.filter((item) => item.children).map((item) => item.key));
    return [
      ...new Set(saved.filter((key): key is string => typeof key === 'string' && allowed.has(key))),
    ];
  } catch {
    return [];
  }
}

function linkedItems(
  items: NavigationItem[],
  selectedKey?: string,
): NonNullable<MenuProps['items']> {
  return items.map(({ key, label, icon, children }) =>
    children
      ? { key, label, icon, children: linkedItems(children, selectedKey) }
      : {
          key,
          icon,
          label: (
            <Link to={key} aria-current={key === selectedKey ? 'page' : undefined}>
              {label}
            </Link>
          ),
        },
  );
}

export function DashboardNavigation({
  items,
  selectedKey,
  activeGroup,
  collapsed,
  storageKey,
  onNavigate,
}: {
  items: NavigationItem[];
  selectedKey?: string;
  activeGroup?: string;
  collapsed: boolean;
  storageKey: string;
  onNavigate: (path: string) => void;
}) {
  const [openKeys, setOpenKeys] = useState(() => {
    const saved = readOpenGroups(storageKey, items);
    return activeGroup && !saved.includes(activeGroup) ? [...saved, activeGroup] : saved;
  });
  const [popupKeys, setPopupKeys] = useState<string[]>([]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(openKeys));
    } catch {
      // Navigation remains available when browser storage is disabled or full.
    }
  }, [openKeys, storageKey]);

  return (
    <Menu
      theme="dark"
      mode="inline"
      inlineIndent={20}
      items={linkedItems(items, selectedKey)}
      selectedKeys={selectedKey ? [selectedKey] : []}
      openKeys={collapsed ? popupKeys : openKeys}
      onOpenChange={collapsed ? setPopupKeys : setOpenKeys}
      onClick={({ key, domEvent }) => {
        // Links handle normal clicks and native browser actions. Keep row/keyboard activation.
        if (
          domEvent.defaultPrevented ||
          domEvent.metaKey ||
          domEvent.ctrlKey ||
          domEvent.shiftKey ||
          domEvent.altKey ||
          ('button' in domEvent && domEvent.button !== 0) ||
          (domEvent.target instanceof Element && domEvent.target.closest('a'))
        )
          return;
        if (key.startsWith('/')) onNavigate(key);
      }}
    />
  );
}
