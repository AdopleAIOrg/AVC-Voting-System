import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'

import { authApi } from '../api/authApi.js'
import { adminApi } from '../api/adminApi.js'
import { monitorApi } from '../api/monitorApi.js'
import LanguageToggle from '../components/ui/LanguageToggle.jsx'
import { getRoleLabel } from '../app/roles.js'
import { queryClient } from '../app/queryClient.js'
import { useAuthStore } from '../stores/authStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useElectionSelectionStore } from '../stores/electionSelectionStore.js'
import { useAdminElectionSelection } from '../features/admin/useAdminElectionSelection.js'
import dashboardLogo from '../features/admin/assets/dashboard/logo.svg'
import dashboardNavIcon from '../features/admin/assets/dashboard/nav-dashboard.svg'
import electionNavIcon from '../features/admin/assets/dashboard/nav-election.svg'
import positionsNavIcon from '../features/admin/assets/dashboard/nav-positions.svg'
import candidatesNavIcon from '../features/admin/assets/dashboard/nav-candidates.svg'
import systemsNavIcon from '../features/admin/assets/dashboard/nav-systems.svg'
import exceptionsNavIcon from '../features/admin/assets/dashboard/nav-exceptions.svg'
import reportsNavIcon from '../features/admin/assets/dashboard/nav-reports.svg'
import auditNavIcon from '../features/admin/assets/dashboard/nav-audit.svg'
import searchIcon from '../features/admin/assets/dashboard/search.svg'
import bellIcon from '../features/admin/assets/dashboard/bell.svg'
import menuIcon from '../features/admin/assets/dashboard/menu.svg'
import workspaceChevron from '../features/admin/assets/dashboard/workspace-chevron.svg'
import profileCircle from '../features/admin/assets/dashboard/profile-circle.svg'
import profileChevron from '../features/admin/assets/dashboard/profile-chevron.svg'
import notificationIndicator from '../features/admin/assets/dashboard/notification-indicator.svg'
import topbarAvatarCircle from '../features/admin/assets/dashboard/topbar-avatar-circle.svg'
import electionMenuIcon from '../features/admin/assets/election/menu.svg'

const adminNavigation = [
  { key: 'dashboard', path: '/admin', end: true, icon: '◫' },
  { key: 'election', path: '/admin/election', icon: '◷' },
  { key: 'positions', path: '/admin/positions', icon: '▤' },
  { key: 'candidates', path: '/admin/candidates', icon: '♙' },
  { key: 'voters', path: '/admin/voters', icon: '♧' },
  { key: 'staff', path: '/admin/staff', icon: '♙' },
  { key: 'systems', path: '/admin/systems', icon: '▦' },
  { key: 'exceptions', path: '/admin/exceptions', icon: '⚑' },
  { key: 'reports', path: '/admin/reports', icon: '▥' },
  { key: 'audit', path: '/admin/audit', icon: '⌕' },
]

const navigationByRole = {
  ADMIN: adminNavigation,
  GATE1_OFFICER: [{ key: 'entry', path: '/entry', end: true, icon: '↳' }],
  ENTRY_OFFICER: [{ key: 'entry', path: '/entry', end: true, icon: '↳' }],
  MONITOR_OFFICER: [{ key: 'monitor', path: '/monitor', end: true, icon: '▦' }],
  MONITOR_SUPERVISOR: [{ key: 'monitor', path: '/monitor', end: true, icon: '▦' }],
  AUDITOR: [
    { key: 'reports', path: '/auditor', end: true, icon: '▥' },
    { key: 'lookups', path: '/auditor/lookups', icon: '⌕' },
  ],
}

const dashboardNavigationIcons = {
  dashboard: dashboardNavIcon,
  election: electionNavIcon,
  positions: positionsNavIcon,
  candidates: candidatesNavIcon,
  voters: candidatesNavIcon,
  staff: candidatesNavIcon,
  systems: systemsNavIcon,
  exceptions: exceptionsNavIcon,
  reports: reportsNavIcon,
  audit: auditNavIcon,
}

function initials(user) {
  const name = user?.display_name ?? user?.name ?? user?.username ?? 'Staff'
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
}

export default function PanelLayout() {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const user = useAuthStore((state) => state.user)
  const clearSession = useAuthStore((state) => state.clearSession)
  const isNavigationOpen = useUiStore((state) => state.isNavigationOpen)
  const isSidebarCollapsed = useUiStore((state) => state.isSidebarCollapsed)
  const closeNavigation = useUiStore((state) => state.closeNavigation)
  const toggleSidebarCollapsed = useUiStore((state) => state.toggleSidebarCollapsed)
  const navigation = navigationByRole[user?.role] ?? []
  const activeItem = useMemo(
    () =>
      [...navigation]
        .sort((a, b) => b.path.length - a.path.length)
        .find((item) =>
          item.end
            ? location.pathname === item.path
            : location.pathname.startsWith(item.path),
        ),
    [location.pathname, navigation],
  )
  const displayName = user?.display_name ?? user?.name ?? user?.username ?? 'Staff'
  const isAdminDashboard = user?.role === 'ADMIN' && location.pathname === '/admin'
  const isAdminElection = user?.role === 'ADMIN' && location.pathname === '/admin/election'
  const isAdminTheme = user?.role === 'ADMIN'
  const isAdminDesignedPage = isAdminDashboard || isAdminElection
  const isBoothStaff = user?.role === 'MONITOR_OFFICER' || user?.role === 'MONITOR_SUPERVISOR'
  const boardQuery = useQuery({
    queryKey: ['monitor', 'board'],
    queryFn: monitorApi.getBoard,
    enabled: isBoothStaff,
  })
  const adminElectionsQuery = useQuery({
    queryKey: ['admin', 'elections'],
    queryFn: adminApi.getElections,
    enabled: user?.role === 'ADMIN',
  })
  const [selectedElectionId] = useAdminElectionSelection(adminElectionsQuery)
  const selectedElection = adminElectionsQuery.data?.find(
    (election) => String(election.id) === selectedElectionId,
  )
  const boothLabel = boardQuery.data?.booths
    ?.map((booth) => `${t('monitor.booth')} ${booth.booth_no}`)
    .join(', ')

  async function handleSignOut() {
    try {
      await authApi.logout()
    } catch {
      // Clear the local session even if the API is unavailable.
    } finally {
      // Remove all cached staff responses before another officer can use this
      // shared computer. This includes queries that are not visible now.
      queryClient.clear()
      clearSession()
      useElectionSelectionStore.getState().clearSelectedElection()
      closeNavigation()
      navigate('/login', { replace: true })
    }
  }

  return (
    <div className={`staff-app-shell ${isSidebarCollapsed ? 'is-sidebar-collapsed' : ''} ${isAdminDesignedPage ? 'is-admin-dashboard' : ''} ${isAdminTheme ? 'is-admin-theme' : ''} ${isAdminElection ? 'is-admin-election' : ''} ${isBoothStaff ? 'is-monitor-board' : ''}`}>
      {isNavigationOpen ? (
        <button
          className="mobile-nav-backdrop"
          aria-label={t('actions.closeNavigation')}
          onClick={closeNavigation}
          type="button"
        />
      ) : null}
      <aside
        className={`staff-sidebar ${isNavigationOpen ? 'is-open' : ''} ${isSidebarCollapsed ? 'is-collapsed' : ''}`}
        id="staff-sidebar"
      >
        <div className="sidebar-head">
          <Link
            aria-label={t('appName')}
            className="brand-lockup sidebar-brand"
            to={navigation[0]?.path ?? '/'}
          >
            <span className="brand-mark" aria-hidden="true">
              {isAdminTheme ? <img src={dashboardLogo} alt="" /> : <span />}
            </span>
            <span className="brand-copy">
              <strong>{isAdminTheme ? 'AVC Election Platform' : t('appName')}</strong>
              <small>{isAdminTheme ? 'Enterprise Edition' : t('appDescriptor')}</small>
            </span>
          </Link>
          <button
            aria-controls="staff-sidebar"
            aria-expanded={!isSidebarCollapsed}
            aria-label={t(isSidebarCollapsed ? 'actions.expandNavigation' : 'actions.collapseNavigation')}
            className="icon-button sidebar-collapse-button"
            onClick={toggleSidebarCollapsed}
            title={t(isSidebarCollapsed ? 'actions.expandNavigation' : 'actions.collapseNavigation')}
            type="button"
          >
            <span aria-hidden="true">{isSidebarCollapsed ? '›' : '‹'}</span>
          </button>
        </div>

        <div className="sidebar-context">
          <span className="sidebar-context-label">{isAdminTheme ? 'Workspace' : t('roleWorkspace', { role: getRoleLabel(user?.role) })}</span>
          {user?.role === 'ADMIN'
            ? <strong title={selectedElection?.name}>{selectedElection?.name ?? 'No election selected'}</strong>
            : boothLabel || user?.desk_name ? <strong>{boothLabel || user.desk_name}</strong> : null}
          {isAdminTheme ? <img className="dashboard-workspace-chevron" src={workspaceChevron} alt="" /> : null}
        </div>

        <nav className="sidebar-navigation" aria-label="Main navigation">
          <p className="nav-section-label">Workspace</p>
          {navigation.map((item) => (
            <NavLink
              aria-label={t(`navigation.${item.key}`)}
              key={item.path}
              className={({ isActive }) =>
                `nav-link ${isActive ? 'is-active' : ''}`
              }
              end={item.end}
              onClick={closeNavigation}
              title={isSidebarCollapsed ? t(`navigation.${item.key}`) : undefined}
              to={item.path}
            >
              <span className="nav-icon" aria-hidden="true">
                {isAdminTheme ? <img src={dashboardNavigationIcons[item.key]} alt="" /> : item.icon}
              </span>
              <span>{t(`navigation.${item.key}`)}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-profile">
            <span className="profile-avatar">{isAdminTheme ? <img src={profileCircle} alt="" /> : null}<b>{initials(user)}</b></span>
            <span className="profile-copy">
              <strong>{displayName}</strong>
              <small>{getRoleLabel(user?.role)}</small> 
            </span>
            <button
              className="icon-button signout-icon"
              aria-label={t('signOut')}
              onClick={handleSignOut}
              title={t('signOut')}
              type="button"
            >
              <span aria-hidden="true">{isAdminTheme ? <img src={profileChevron} alt="" /> : '↗'}</span>
            </button>
          </div>
        </div>
      </aside>

      <div className="staff-main-column">
        <header className="staff-topbar">
          {isAdminTheme ? (
            <button className="dashboard-topbar-menu" aria-label={t(isSidebarCollapsed ? 'actions.expandNavigation' : 'actions.collapseNavigation')} onClick={toggleSidebarCollapsed} type="button">
              <img src={isAdminElection ? electionMenuIcon : menuIcon} alt="" />
            </button>
          ) : null}
          <button
            className="icon-button mobile-menu-button"
            aria-label={t('actions.openNavigation')}
            onClick={() => useUiStore.getState().toggleNavigation()}
            type="button"
          >
            <span aria-hidden="true">☰</span>
          </button>
          <div className="breadcrumb">
            <span>AVC Election</span>
            <span aria-hidden="true">/</span>
            <strong>{activeItem ? t(`navigation.${activeItem.key}`) : getRoleLabel(user?.role)}</strong>
          </div>
          <div className="topbar-actions">
            {isAdminDashboard ? (
              <>
                <label className="dashboard-global-search">
                  <img src={searchIcon} alt="" />
                  <input aria-label="Search dashboard" placeholder="Search voters, candidates, booths..." type="search" />
                </label>
                <span className="dashboard-notification" aria-label="Notifications">
                  <img src={bellIcon} alt="" />
                  <img className="dashboard-notification-indicator" src={notificationIndicator} alt="" />
                </span>
              </>
            ) : null}
            {user?.role === 'ADMIN' && selectedElection && !isAdminDesignedPage ? (
              <Link className="topbar-current-election" title="Change election in Election setup" to="/admin/election">
                <span>Election</span>
                <strong>{selectedElection.name}</strong>
                <span className="topbar-current-status">{selectedElection.status}</span>
              </Link>
            ) : null}
            <LanguageToggle className="topbar-language" />
            {isAdminDashboard ? <span className="dashboard-topbar-avatar" aria-label={displayName}><img src={topbarAvatarCircle} alt="" /><b>{initials(user)}</b></span> : null}
          </div>
        </header>
        <main className="staff-page-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
