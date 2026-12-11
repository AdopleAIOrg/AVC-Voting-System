import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'

import { adminApi } from '../../api/adminApi.js'
import BallotHeader from '../../components/ui/BallotHeader.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { useAdminElectionSelection } from './useAdminElectionSelection.js'

const reportTabs = [
  { key: 'RESULTS', label: 'Results' },
]

function formatCount(value) {
  return Number(value ?? 0).toLocaleString()
}

function CandidatePortrait({ candidate, eager = false }) {
  const [hasImageError, setHasImageError] = useState(false)
  if (!candidate.photo_url || hasImageError) {
    const initial = candidate.candidate_ta?.trim().slice(0, 1) || '•'
    return <span className="report-candidate-photo-placeholder" aria-hidden="true">{initial}</span>
  }
  return (
    <img
      alt={`${candidate.candidate_ta} photo`}
      className="report-candidate-photo"
      decoding="async"
      loading={eager ? 'eager' : 'lazy'}
      onError={() => setHasImageError(true)}
      src={candidate.photo_url}
    />
  )
}

function ResultsPrintReport({ election, positions, isOpen }) {
  return (
    <div className="results-print-root">
      {positions.map((position) => (
        <article className="results-print-page" key={position.position_id} lang="ta">
          <BallotHeader className="results-print-ballot-header" />
          <div className="results-print-election">
            <strong>{election.name}</strong>
            <span>{isOpen ? 'LIVE RESULTS' : 'FINAL RESULTS'} · {election.status}</span>
          </div>
          <section className="results-print-position">
            <div className="results-print-position-heading">
              <span>{String(position.display_order).padStart(2, '0')}</span>
              <h2>{position.position_name_ta || position.position_name}</h2>
            </div>
            <table className="results-print-table">
              <thead>
                <tr>
                  <th>வரிசை எண்</th>
                  <th>வேட்பாளர் பெயர்</th>
                  <th>வேட்பாளர் புகைப்படம்</th>
                  <th>வாக்குகள்</th>
                  <th>வாக்கு சதவீதம்</th>
                  <th>கையொப்பம்</th>
                </tr>
              </thead>
              <tbody>
                {position.candidates.length ? position.candidates.map((candidate, index) => {
                  const candidateVotes = Number(candidate.vote_count ?? 0)
                  const totalPositionVotes = position.candidates.reduce(
                    (total, row) => total + Number(row.vote_count ?? 0),
                    0,
                  )
                  const votePercentage = totalPositionVotes
                    ? `${((candidateVotes / totalPositionVotes) * 100).toFixed(2)} %`
                    : '0.00 %'
                  return (
                    <tr key={candidate.candidate_id}>
                      <td>{candidate.ballot_no ?? index + 1}</td>
                      <td>{candidate.candidate_ta}</td>
                      <td className="results-print-photo-cell"><CandidatePortrait candidate={candidate} eager /></td>
                      <td>{formatCount(candidateVotes)}</td>
                      <td>{votePercentage}</td>
                      <td className="results-print-signature-cell" />
                    </tr>
                  )
                }) : <tr><td colSpan="6">இந்தப் பதவிக்கு வேட்பாளர்கள் இல்லை.</td></tr>}
              </tbody>
            </table>
          </section>
          <footer className="results-print-signoff">
            <span>இப்படிக்கு</span>
            <span>தேர்தல் அதிகாரி கையொப்பம்</span>
          </footer>
        </article>
      ))}
    </div>
  )
}

export default function ReportsWorkspace() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState('RESULTS')
  const [exportJobId, setExportJobId] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [printingResults, setPrintingResults] = useState(false)
  const [confirmation, setConfirmation] = useState(null)

  const electionsQuery = useQuery({
    queryKey: ['admin', 'elections'],
    queryFn: adminApi.getElections,
    refetchInterval: 15_000,
  })
  const [selectedElectionId, setSelectedElectionId] = useAdminElectionSelection(electionsQuery)
  const elections = electionsQuery.data ?? []
  const selectedElection = elections.find((election) => String(election.id) === selectedElectionId) ?? null
  const isClosed = selectedElection?.status === 'CLOSED' || selectedElection?.status === 'PUBLISHED'
  const isOpen = selectedElection?.status === 'OPEN'

  useEffect(() => {
    setExportJobId('')
    setDownloadError('')
  }, [selectedElectionId, activeTab])

  useEffect(() => {
    if (!printingResults) return undefined
    let isActive = true
    const handleAfterPrint = () => setPrintingResults(false)
    window.addEventListener('afterprint', handleAfterPrint)
    const timerId = window.setTimeout(() => {
      const openPrintDialog = async () => {
        try {
          if (document.fonts?.ready) await document.fonts.ready
          const images = Array.from(document.querySelectorAll('.results-print-root img'))
          await Promise.all(images.map((image) => image.decode().catch(() => undefined)))
          if (isActive) window.print()
        } catch {
          if (isActive) setPrintingResults(false)
        }
      }
      openPrintDialog()
    }, 100)
    return () => {
      isActive = false
      window.clearTimeout(timerId)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [printingResults])

  const reconciliationQuery = useQuery({
    queryKey: ['admin', 'reports', 'reconciliation', selectedElectionId],
    queryFn: () => adminApi.getReconciliationReport(selectedElectionId),
    enabled: Boolean(selectedElectionId),
    refetchInterval: isClosed ? 15_000 : false,
  })
  const reconciliationPassed = reconciliationQuery.data?.passed === true
  const resultsAvailable = isOpen || (isClosed && reconciliationPassed)
  const resultsQuery = useQuery({
    queryKey: ['admin', 'reports', 'results', selectedElectionId],
    queryFn: () => adminApi.getFinalResults(selectedElectionId),
    enabled: Boolean(selectedElectionId) && resultsAvailable,
    refetchInterval: isOpen ? 5_000 : false,
  })

  const publishMutation = useMutation({
    mutationFn: adminApi.publishResults,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'elections'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'reports', 'reconciliation', selectedElectionId] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'reports', 'results', selectedElectionId] })
    },
  })
  const exportMutation = useMutation({
    mutationFn: adminApi.requestReportExport,
    onSuccess: (job) => {
      setDownloadError('')
      setExportJobId(job.id)
    },
  })
  const exportJobQuery = useQuery({
    queryKey: ['admin', 'reports', 'export', exportJobId],
    queryFn: () => adminApi.getReportExport(exportJobId),
    enabled: Boolean(exportJobId),
    refetchInterval: (query) => ['QUEUED', 'RUNNING'].includes(query.state.data?.status) ? 1_500 : false,
  })

  const resultsPositions = resultsQuery.data?.positions ?? []
  const requestedPositionId = searchParams.get('position')
  const selectedPosition = resultsPositions.find(
    (position) => String(position.position_id) === requestedPositionId,
  ) ?? null
  const canPrintResults = activeTab === 'RESULTS'
    && resultsAvailable
    && Boolean(resultsQuery.data)
    && resultsPositions.length > 0
  const canExportActiveReport = activeTab === 'RESULTS' && resultsAvailable

  function requestExport(exportFormat) {
    if (!selectedElectionId) return
    exportMutation.mutate({
      election_id: Number(selectedElectionId),
      report_type: 'FINAL_RESULTS',
      export_format: exportFormat,
    })
  }

  function selectElection(electionId) {
    setSelectedElectionId(electionId)
    const nextParams = new URLSearchParams(searchParams)
    nextParams.delete('position')
    setSearchParams(nextParams, { replace: true })
  }

  function openPosition(position) {
    const nextParams = new URLSearchParams(searchParams)
    nextParams.set('position', String(position.position_id))
    setSearchParams(nextParams)
  }

  function showAllPositions() {
    const nextParams = new URLSearchParams(searchParams)
    nextParams.delete('position')
    setSearchParams(nextParams, { replace: true })
  }

  function exportPdf() {
    if (activeTab === 'RESULTS') {
      if (canPrintResults) setPrintingResults(true)
      return
    }
    requestExport('PDF')
  }

  async function downloadExport() {
    if (!exportJobQuery.data?.id) return
    setDownloadError('')
    try {
      const file = await adminApi.downloadReportExport(exportJobQuery.data.id)
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      const extension = exportJobQuery.data.export_format === 'PDF' ? 'pdf' : 'xlsx'
      link.href = url
      link.download = `election-${selectedElectionId}-${exportJobQuery.data.report_type.toLowerCase().replaceAll('_', '-')}.${extension}`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
    } catch (error) {
      setDownloadError(error.message)
    }
  }

  return (
    <section className="reports-workspace figma-reports-card" aria-label="Election reports">
      <div className="reports-card-heading">
        <div>
          <h2>Reports</h2>
          <p>View final election results.</p>
        </div>
        <header className="reports-toolbar figma-reports-toolbar">
        {elections.length ? (
          <label className="form-field reports-election-field figma-reports-election-field" htmlFor="reports-election">
            <span>Election</span>
            <select
              id="reports-election"
              onChange={(event) => selectElection(event.target.value)}
              value={selectedElectionId}
            >
              {elections.map((election) => (
                <option key={election.id} value={String(election.id)}>
                  {election.name} · {election.status}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="reports-export-controls" aria-label="Export report">
          <button
            className="button button-secondary"
            disabled={!selectedElectionId || (activeTab === 'RESULTS'
              ? !canPrintResults || printingResults
              : exportMutation.isPending || !canExportActiveReport)}
            onClick={exportPdf}
            title={activeTab === 'RESULTS' ? 'Use the print dialog to save this report as a PDF.' : undefined}
            type="button"
          >
            Export PDF
          </button>
          <button
            className="button button-secondary"
            disabled={!selectedElectionId || exportMutation.isPending || !canExportActiveReport}
            onClick={() => requestExport('XLSX')}
            type="button"
          >
            Export Excel
          </button>
        </div>
        </header>
      </div>

      {electionsQuery.isPending ? <p role="status">Loading elections…</p> : null}
      {electionsQuery.isError ? <p className="form-error" role="alert">{electionsQuery.error.message}</p> : null}
      {!electionsQuery.isPending && !electionsQuery.isError && !elections.length ? (
        <p className="reports-empty">Create an election before generating reports.</p>
      ) : null}

      {selectedElection ? (
        <>
          <nav className="reports-tabs" aria-label="Report type">
            {reportTabs.map((tab) => (
              <button
                aria-current={activeTab === tab.key ? 'page' : undefined}
                className={`reports-tab ${activeTab === tab.key ? 'is-active' : ''}`}
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {(exportMutation.isError || downloadError) ? (
            <p className="form-error" role="alert">{downloadError || exportMutation.error.message}</p>
          ) : null}
          {exportJobQuery.data ? (
            <div className="report-export-status" role="status" aria-live="polite">
              <span>{exportJobQuery.data.status === 'READY' ? 'Export is ready.' : exportJobQuery.data.status === 'FAILED' ? exportJobQuery.data.error_message : 'Preparing export…'}</span>
              {exportJobQuery.data.status === 'READY' ? (
                <button className="button button-secondary" onClick={downloadExport} type="button">Download</button>
              ) : null}
            </div>
          ) : null}

          {activeTab === 'RESULTS' ? (
            <section className="report-view" aria-labelledby="final-results-title">
              <div className="report-section-heading">
                <div>
                  <p className="eyebrow">{isOpen ? 'LIVE RESULTS' : 'CLOSED ELECTION'}</p>
                  <h2 id="final-results-title">{isOpen ? 'Live results' : 'Final results'}</h2>
                  <p>{selectedPosition
                    ? isOpen
                      ? `Provisional candidate totals for ${selectedPosition.position_name}.`
                      : `Final candidate totals for ${selectedPosition.position_name}, from valid submitted ballots.`
                    : isOpen
                      ? `Provisional totals across ${resultsPositions.length} positions. Results refresh automatically while the election is open.`
                      : `Final candidate totals across ${resultsPositions.length} positions, from valid submitted ballots.`}</p>
                </div>
                {isOpen ? <span className="report-live-badge"><i aria-hidden="true" />LIVE | Refreshes every 5 seconds</span> : null}
                {selectedElection.status === 'CLOSED' && reconciliationPassed ? (
                  <button
                    className="button button-primary"
                    disabled={publishMutation.isPending}
                    onClick={() => {
                      setConfirmation({
                        title: 'Publish election results?',
                        message: 'Publish the reconciled election results?',
                        confirmLabel: 'Publish results',
                        onConfirm: () => publishMutation.mutate(Number(selectedElectionId)),
                      })
                    }}
                    type="button"
                  >
                    {publishMutation.isPending ? 'Publishing…' : 'Publish results'}
                  </button>
                ) : null}
              </div>
              {publishMutation.isError ? <p className="form-error" role="alert">{publishMutation.error.message}</p> : null}
              {selectedElection.status === 'DRAFT' ? <p className="report-lock-message">Results will appear after the election opens.</p> : null}
              {isClosed && reconciliationQuery.isPending ? <p role="status">Checking reconciliation before showing results…</p> : null}
              {isClosed && reconciliationQuery.data && !reconciliationPassed ? (
                <p className="report-lock-message">Final results are hidden until reconciliation passes. Review the reconciliation status on the dashboard.</p>
              ) : null}
              {resultsAvailable && resultsQuery.isPending ? <p role="status">Loading results…</p> : null}
              {resultsAvailable && resultsQuery.isError ? <p className="form-error" role="alert">{resultsQuery.error.message}</p> : null}
              {resultsAvailable && resultsQuery.data ? (
                resultsPositions.length ? (
                  selectedPosition ? (
                    <>
                      <div className="results-detail-navigation">
                        <button className="results-back-button" onClick={showAllPositions} type="button">
                          <span aria-hidden="true">←</span> All {resultsPositions.length} positions
                        </button>
                        <span>Position {selectedPosition.display_order} of {resultsPositions.length}</span>
                      </div>
                      <section className="final-results-position results-position-detail" key={selectedPosition.position_id}>
                        <header>
                          <span className="results-position-order">{String(selectedPosition.display_order).padStart(2, '0')}</span>
                          <div>
                            <strong>{selectedPosition.position_name_ta || selectedPosition.position_name}</strong>
                            <small>{selectedPosition.position_name}</small>
                          </div>
                        </header>
                        <div className="report-table-wrap">
                          <table className="report-table">
                            <thead><tr><th>Order</th><th>Candidate</th><th>Votes</th></tr></thead>
                            <tbody>
                              {selectedPosition.candidates.length ? selectedPosition.candidates.map((candidate, index) => (
                                <tr key={candidate.candidate_id}>
                                  <td>{index + 1}</td>
                                  <td className="report-candidate-cell">
                                    <CandidatePortrait candidate={candidate} />
                                    <span><strong>{candidate.candidate_ta}</strong>{candidate.candidate_en ? <small>{candidate.candidate_en}</small> : null}</span>
                                  </td>
                                  <td>{formatCount(candidate.vote_count)}</td>
                                </tr>
                              )) : <tr><td className="report-no-candidates" colSpan="3">No candidates are configured for this position.</td></tr>}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  ) : (
                    <div className="results-position-grid">
                      {resultsPositions.map((position) => {
                        const candidates = position.candidates ?? []
                        const leader = candidates[0]
                        return (
                          <button
                            aria-label={`View candidate results for ${position.position_name}`}
                            className="results-position-card"
                            key={position.position_id}
                            onClick={() => openPosition(position)}
                            type="button"
                          >
                            <span className="results-position-order">{String(position.display_order).padStart(2, '0')}</span>
                            <span className="results-position-card-title">
                              <strong>{position.position_name_ta || position.position_name}</strong>
                              <small>{position.position_name}</small>
                            </span>
                            <span className="results-position-card-count">{formatCount(candidates.length)} candidates</span>
                            <span className="results-position-card-leader">
                              <small>{isOpen ? 'Current leader' : 'Top candidate'}</small>
                              {leader ? (
                                <>
                                  <strong>{leader.candidate_ta}</strong>
                                  <span>{formatCount(leader.vote_count)} votes</span>
                                </>
                              ) : <span>No candidate results yet</span>}
                            </span>
                            <span className="results-position-card-action">View results <span aria-hidden="true">→</span></span>
                          </button>
                        )
                      })}
                    </div>
                  )
                ) : (
                  <p className="reports-empty">No candidate results are available for this election.</p>
                )
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
      {activeTab === 'RESULTS' && printingResults && selectedElection && resultsQuery.data ? (
        <ResultsPrintReport
          election={selectedElection}
          isOpen={isOpen}
          positions={selectedPosition ? [selectedPosition] : resultsPositions}
        />
      ) : null}
      <ConfirmDialog
        cancelLabel="Cancel"
        confirmLabel={confirmation?.confirmLabel}
        isOpen={Boolean(confirmation)}
        message={confirmation?.message}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          confirmation?.onConfirm()
          setConfirmation(null)
        }}
        title={confirmation?.title}
      />
    </section>
  )
}
