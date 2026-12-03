import VoterDashboard from './VoterDashboard.jsx'
import PageHeader from '../../components/ui/PageHeader.jsx'

export default function AdminHome() {
  return (
    <>
      <PageHeader title="Dashboard" description="Voter turnout for the selected election." />
      <VoterDashboard />
    </>
  )
}
