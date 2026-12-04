import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'

import { adminApi } from '../../api/adminApi.js'
import { useAdminElectionSelection } from './useAdminElectionSelection.js'
import ballotIllustration from './assets/dashboard/ballot-box-and-waves.png'
import calendarIcon from './assets/dashboard/calendar.svg'
import totalIcon from './assets/dashboard/metric-total.svg'
import enteredIcon from './assets/dashboard/metric-entered.svg'
import votedIcon from './assets/dashboard/metric-voted.svg'
import notEnteredIcon from './assets/dashboard/metric-not-entered.svg'
import activityLines from './assets/dashboard/activity-lines.svg'
import settingsIcon from './assets/dashboard/settings.svg'
import arrowIcon from './assets/dashboard/arrow.svg'
import statusDot from './assets/dashboard/status-dot.svg'
import selectorChevron from './assets/dashboard/selector-chevron.svg'
import enteredDot from './assets/dashboard/entered-dot.svg'
import votedDot from './assets/dashboard/voted-dot.svg'

const summaryCards = [
  { key: 'total_voters', label: 'Total Voters', icon: totalIcon },
  { key: 'entered_voters', label: 'Entered, Not Voted', icon: enteredIcon },
  { key: 'voted_voters', label: 'Voted', icon: votedIcon },
  { key: 'not_entered_voters', label: 'Not Entered', icon: notEnteredIcon },
]

function genderLabel(gender) {
  if (gender === 'M') return 'Male'
  if (gender === 'F') return 'Female'
  return gender
}

export default function VoterDashboard() {
  const electionsQuery = useQuery({
    queryKey: ['admin', 'elections'],
    queryFn: adminApi.getElections,
  })
  const [selectedElectionId, setSelectedElectionId] = useAdminElectionSelection(electionsQuery)
  const elections = electionsQuery.data ?? []
  const selectedElection = elections.find((item) => String(item.id) === selectedElectionId)

  const summaryQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'voter-summary', selectedElectionId],
    queryFn: () => adminApi.getVoterDashboardSummary(selectedElectionId),
    enabled: Boolean(selectedElectionId),
    refetchInterval: 10_000,
  })
  const thokuthiGenderQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'thokuthi-gender', selectedElectionId],
    queryFn: () => adminApi.getThokuthiGenderCounts(selectedElectionId),
    enabled: Boolean(selectedElectionId),
    refetchInterval: 10_000,
  })

  const { genderColumns, thokuthiRows } = useMemo(() => {
    const items = thokuthiGenderQuery.data?.items ?? []
    const codes = [...new Set(items.map((item) => item.gender).filter(Boolean))]
    const columns = [...new Set(['M', 'F', ...codes.filter((code) => code !== 'M' && code !== 'F')])]
    const groups = new Map()

    for (const item of items) {
      const key = item.thokuthi ?? ''
      if (!groups.has(key)) {
        groups.set(key, { thokuthi: key, counts: Object.fromEntries(columns.map((column) => [column, 0])) })
      }
      const gender = item.gender || 'UNSPECIFIED'
      groups.get(key).counts[gender] = item.voter_count
    }

    const rows = [...groups.values()]
      .map((row) => ({ ...row, total: Object.values(row.counts).reduce((sum, count) => sum + count, 0) }))
      .sort((left, right) => {
        if (!left.thokuthi) return 1
        if (!right.thokuthi) return -1
        return left.thokuthi.localeCompare(right.thokuthi)
      })
    return { genderColumns: columns, thokuthiRows: rows }
  }, [thokuthiGenderQuery.data])

  const summary = summaryQuery.data
  const turnout = summary?.total_voters
    ? (Number(summary.voted_voters ?? 0) / Number(summary.total_voters)) * 100
    : 0

  return (
    <section className="election-dashboard" aria-labelledby="voter-dashboard-title">
      <header className="election-dashboard-welcome">
        <img src={ballotIllustration} alt="" />
        <div className="election-dashboard-welcome-copy">
          <p>Good morning, Administrator 👋</p>
          <h1 id="voter-dashboard-title">Election Dashboard</h1>
          <span>Real-time overview of voter turnout and election progress.</span>
        </div>
      </header>
      <div className="election-dashboard-content">
        <div className="election-dashboard-election-bar">
          <span className="election-dashboard-election-symbol"><img src={calendarIcon} alt="" /></span>
          <label className="election-dashboard-picker" htmlFor="voter-dashboard-election">
            <span>Election</span>
            <select id="voter-dashboard-election" onChange={(event) => setSelectedElectionId(event.target.value)} value={selectedElectionId} disabled={!elections.length}>
              {!elections.length ? <option value="">No election selected</option> : null}
              {elections.map((election) => <option key={election.id} value={String(election.id)}>{election.name}</option>)}
            </select>
            <img className="election-dashboard-selector-chevron" src={selectorChevron} alt="" />
          </label>
          {selectedElection ? (
            <>
              <span className={`election-dashboard-status ${selectedElection.status === 'OPEN' ? 'is-open' : ''}`}>{selectedElection.status === 'OPEN' ? <img src={statusDot} alt="" /> : <i />}{selectedElection.status}</span>
              <div className="election-dashboard-date">
                <small>Started</small>
                <strong>{selectedElection.start_time ? new Date(selectedElection.start_time).toLocaleString() : 'Not started'}</strong>
              </div>
            </>
          ) : null}
          <div className="election-dashboard-links">
            <Link to="/admin/election"><img src={settingsIcon} alt="" /> Manage Election</Link>
            <Link to="/admin/reports">View Reports <img src={arrowIcon} alt="" /></Link>
          </div>
        </div>

      {electionsQuery.isPending ? <p role="status">Loading elections…</p> : null}
      {electionsQuery.isError ? <p className="form-error" role="alert">{electionsQuery.error.message}</p> : null}
      {!electionsQuery.isPending && !electionsQuery.isError && !elections.length ? (
        <p className="voter-dashboard-empty">Create an election and import voters to see dashboard totals. <Link to="/admin/election">Go to Election setup</Link></p>
      ) : null}

      {selectedElectionId ? (
        <>
          {summaryQuery.isPending ? <p role="status">Loading voter totals…</p> : null}
          {summaryQuery.isError ? <p className="form-error" role="alert">{summaryQuery.error.message}</p> : null}
          {summary ? (
            <div className="election-dashboard-metrics">
              {summaryCards.map((card) => (
                <article className="election-dashboard-metric" key={card.key}>
                  <img src={card.icon} alt="" />
                  <div><span>{card.label}</span><strong>{Number(summary[card.key] ?? 0).toLocaleString()}</strong></div>
                </article>
              ))}
              <article className="election-dashboard-metric is-turnout">
                <span className="election-dashboard-donut" style={{ '--turnout': `${Math.min(100, Math.max(0, turnout))}%` }} aria-hidden="true" />
                <div><span>Turnout</span><strong>{turnout.toFixed(2)}%</strong></div>
              </article>
            </div>
          ) : null}

          <div className="election-dashboard-details">
          <section className="election-dashboard-card">
            <h2>Thokuthi by Gender</h2>
            {thokuthiGenderQuery.isPending ? <p role="status">Loading Thokuthi counts…</p> : null}
            {thokuthiGenderQuery.isError ? <p className="form-error" role="alert">{thokuthiGenderQuery.error.message}</p> : null}
            {!thokuthiGenderQuery.isPending && !thokuthiGenderQuery.isError ? (
              thokuthiRows.length ? (
                <div className="election-dashboard-table-wrap">
                  <table className="election-dashboard-table">
                    <thead>
                      <tr>
                        <th scope="col">Thokuthi (தொகுதி)</th>
                        {genderColumns.map((gender) => <th key={gender} scope="col">{genderLabel(gender)}</th>)}
                        <th scope="col">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {thokuthiRows.map((row) => (
                        <tr key={row.thokuthi || 'unspecified'}>
                          <th scope="row">{row.thokuthi || 'Unspecified'}</th>
                          {genderColumns.map((gender) => <td key={gender}>{row.counts[gender].toLocaleString()}</td>)}
                          <td>{row.total.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="voter-dashboard-empty">No voters have been imported for this election. <Link to="/admin/voters">Go to Voters</Link></p>
              )
            ) : null}
          </section>
          <section className="election-dashboard-card election-dashboard-activity">
            <div className="election-dashboard-card-heading">
              <h2>Voter Activity (Last 7 Days)</h2>
              <div className="election-dashboard-legend"><span><img src={enteredDot} alt="" /> Entered</span><span><img src={votedDot} alt="" /> Voted</span></div>
            </div>
            <div className="election-dashboard-chart" aria-label="Design preview of voter activity chart">
              <div className="election-dashboard-chart-grid"><span>20</span><span>15</span><span>10</span><span>5</span><span>0</span></div>
              <img src={activityLines} alt="" />
              <div className="election-dashboard-chart-days"><span>Day 1</span><span>Day 2</span><span>Day 3</span><span>Day 4</span><span>Day 5</span><span>Day 6</span><span>Day 7</span></div>
            </div>
            <p className="election-dashboard-preview-note">Sample chart · activity data unavailable</p>
          </section>
          </div>
        </>
      ) : null}
      </div>
    </section>
  )
}
