import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'

import { adminApi } from '../../api/adminApi.js'
import { useAdminElectionSelection } from './useAdminElectionSelection.js'
import ballotIllustration from './assets/dashboard/ballot-box-and-waves.png'
import calendarIcon from './assets/dashboard/calendar.svg'
import totalIcon from './assets/dashboard/metric-total.svg'
import enteredIcon from './assets/dashboard/metric-entered.svg'
import votedIcon from './assets/dashboard/metric-voted.svg'
import notEnteredIcon from './assets/dashboard/metric-not-entered.svg'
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
  if (gender === 'M') return 'ஆண்'
  if (gender === 'F') return 'பெண்'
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
  const [turnoutExportJobId, setTurnoutExportJobId] = useState('')
  const [turnoutExportError, setTurnoutExportError] = useState('')

  const overviewQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'overview', selectedElectionId],
    queryFn: () => adminApi.getVoterDashboardOverview(selectedElectionId),
    enabled: Boolean(selectedElectionId),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  })
  useEffect(() => {
    setTurnoutExportJobId('')
    setTurnoutExportError('')
  }, [selectedElectionId])

  const turnoutExportMutation = useMutation({
    mutationFn: adminApi.requestReportExport,
    onSuccess: (job) => {
      setTurnoutExportError('')
      setTurnoutExportJobId(job.id)
    },
  })
  const turnoutExportJobQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'turnout-export', turnoutExportJobId],
    queryFn: () => adminApi.getReportExport(turnoutExportJobId),
    enabled: Boolean(turnoutExportJobId),
    refetchInterval: (query) => ['QUEUED', 'RUNNING'].includes(query.state.data?.status) ? 1_500 : false,
  })

  const { genderColumns, thokuthiRows } = useMemo(() => {
    const items = overviewQuery.data?.thokuthi_gender?.items ?? []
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
  }, [overviewQuery.data])

  const summary = overviewQuery.data?.summary
  const reconciliation = overviewQuery.data?.reconciliation
  const turnout = Number(overviewQuery.data?.turnout?.percentage ?? 0)
  const reconciliationState = reconciliation?.ready_to_publish
    ? 'PASS'
    : reconciliation?.is_closed
      ? 'CHECK REQUIRED'
      : 'IN PROGRESS'
  const activityChart = useMemo(() => {
    const items = overviewQuery.data?.activity?.items ?? []
    const maximum = Math.max(1, ...items.flatMap((item) => [Number(item.entered ?? 0), Number(item.voted ?? 0)]))
    const width = 700
    const height = 150
    const left = 42
    const right = 690
    const top = 10
    const bottom = 130
    const xStep = items.length > 1 ? (right - left) / (items.length - 1) : 0
    const point = (value, index) => `${left + (index * xStep)},${bottom - ((Number(value ?? 0) / maximum) * (bottom - top))}`
    return {
      items,
      maximum,
      enteredPoints: items.map((item, index) => point(item.entered, index)).join(' '),
      votedPoints: items.map((item, index) => point(item.voted, index)).join(' '),
      width,
      height,
    }
  }, [overviewQuery.data])

  function requestTurnoutExport(exportFormat) {
    if (!selectedElectionId || turnoutExportMutation.isPending) return
    setTurnoutExportError('')
    turnoutExportMutation.mutate({
      election_id: Number(selectedElectionId),
      report_type: 'TURNOUT',
      export_format: exportFormat,
    })
  }

  async function downloadTurnoutExport() {
    if (!turnoutExportJobQuery.data?.id) return
    try {
      const file = await adminApi.downloadReportExport(turnoutExportJobQuery.data.id)
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      const extension = turnoutExportJobQuery.data.export_format === 'PDF' ? 'pdf' : 'xlsx'
      link.href = url
      link.download = `election-${selectedElectionId}-turnout.${extension}`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
    } catch (error) {
      setTurnoutExportError(error.message)
    }
  }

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
          {overviewQuery.isPending ? <p role="status">Loading dashboard data…</p> : null}
          {overviewQuery.isError ? <p className="form-error" role="alert">{overviewQuery.error.message}</p> : null}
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
            {overviewQuery.isPending ? <p role="status">Loading Thokuthi counts…</p> : null}
            {!overviewQuery.isPending && !overviewQuery.isError ? (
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
              <h2>Voter Activity (Hourly)</h2>
              <div className="election-dashboard-activity-actions">
                <div className="election-dashboard-legend"><span><img src={enteredDot} alt="" /> Entered</span><span><img src={votedDot} alt="" /> Voted</span></div>
                <button className="button button-secondary election-dashboard-export-button" disabled={!selectedElectionId || turnoutExportMutation.isPending} onClick={() => requestTurnoutExport('PDF')} type="button">PDF</button>
                <button className="button button-secondary election-dashboard-export-button" disabled={!selectedElectionId || turnoutExportMutation.isPending} onClick={() => requestTurnoutExport('XLSX')} type="button">Excel</button>
              </div>
            </div>
            {turnoutExportMutation.isError || turnoutExportError ? <p className="form-error" role="alert">{turnoutExportError || turnoutExportMutation.error.message}</p> : null}
            {turnoutExportJobQuery.data ? (
              <div className="election-dashboard-export-status" role="status" aria-live="polite">
                <span>{turnoutExportJobQuery.data.status === 'READY' ? 'Turnout export is ready.' : turnoutExportJobQuery.data.status === 'FAILED' ? turnoutExportJobQuery.data.error_message : 'Preparing turnout export…'}</span>
                {turnoutExportJobQuery.data.status === 'READY' ? <button className="button button-secondary election-dashboard-export-button" onClick={downloadTurnoutExport} type="button">Download</button> : null}
              </div>
            ) : null}
            {overviewQuery.isPending ? <p role="status">Loading hourly activity…</p> : null}
            {!overviewQuery.isPending && !overviewQuery.isError ? (
              <div className="election-dashboard-chart" aria-label="Hourly voter activity chart">
                <div className="election-dashboard-chart-grid"><span>{activityChart.maximum}</span><span>{Math.round(activityChart.maximum * 0.75)}</span><span>{Math.round(activityChart.maximum * 0.5)}</span><span>{Math.round(activityChart.maximum * 0.25)}</span><span>0</span></div>
                <svg aria-hidden="true" className="election-dashboard-chart-svg" preserveAspectRatio="none" viewBox={`0 0 ${activityChart.width} ${activityChart.height}`}>
                  <polyline fill="rgba(35, 78, 255, 0.12)" points={`${activityChart.enteredPoints} ${activityChart.enteredPoints ? ` ${activityChart.width - 10},${activityChart.height} 42,${activityChart.height}` : ''}`} stroke="none" />
                  <polyline fill="none" points={activityChart.enteredPoints} stroke="#174bff" strokeWidth="2.5" />
                  <polyline fill="none" points={activityChart.votedPoints} stroke="#008c35" strokeWidth="2" />
                  {activityChart.items.map((item, index) => {
                    const x = activityChart.items.length > 1 ? 42 + ((index * (690 - 42)) / (activityChart.items.length - 1)) : 42
                    return <g key={item.start_time}><circle cx={x} cy={130 - ((Number(item.entered ?? 0) / activityChart.maximum) * 120)} fill="#fff" r="3.5" stroke="#174bff" strokeWidth="2" /><circle cx={x} cy={130 - ((Number(item.voted ?? 0) / activityChart.maximum) * 120)} fill="#fff" r="3.5" stroke="#008c35" strokeWidth="2" /></g>
                  })}
                </svg>
                <div className="election-dashboard-chart-days">{activityChart.items.map((item) => <span key={item.start_time}>{item.label}</span>)}</div>
              </div>
            ) : null}
            {!overviewQuery.isPending && !overviewQuery.isError && !activityChart.items.length ? (
              <p className="election-dashboard-preview-note">No election activity window is available.</p>
            ) : null}
          </section>
          <section className="election-dashboard-card election-dashboard-reconciliation">
            <div className="election-dashboard-card-heading">
              <h2>Reconciliation</h2>
              <span className={`election-dashboard-reconciliation-status ${reconciliation?.ready_to_publish ? 'is-passed' : reconciliation?.is_closed ? 'is-failed' : 'is-progress'}`}>
                {reconciliationState}
              </span>
            </div>
            {overviewQuery.isPending ? <p role="status">Loading reconciliation…</p> : null}
            {!overviewQuery.isPending && !overviewQuery.isError && reconciliation ? (
              <>
                <div className="election-dashboard-reconciliation-summary">
                  <span>Voted voters <strong>{reconciliation.voted_voters.toLocaleString()}</strong></span>
                  <span>Valid ballots <strong>{reconciliation.valid_ballots.toLocaleString()}</strong></span>
                  <span>Submitted votes <strong>{reconciliation.submitted_votes.toLocaleString()}</strong></span>
                  <span>Expected votes <strong>{reconciliation.expected_votes.toLocaleString()}</strong></span>
                </div>
                <div className="election-dashboard-reconciliation-checks">
                  <span className={reconciliation.checks.voted_voters_match_valid_ballots ? 'is-passed' : 'is-failed'}>{reconciliation.checks.voted_voters_match_valid_ballots ? '✓' : '✕'} Voted voters match valid ballots</span>
                  <span className={reconciliation.checks.vote_rows_match_ballot_total ? 'is-passed' : 'is-failed'}>{reconciliation.checks.vote_rows_match_ballot_total ? '✓' : '✕'} Submitted votes match expected total</span>
                </div>
              </>
            ) : null}
          </section>
          </div>
        </>
      ) : null}
      </div>
    </section>
  )
}
