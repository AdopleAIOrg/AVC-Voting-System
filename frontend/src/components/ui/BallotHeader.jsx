import agaramMahalImage from '../../assets/images/branding/agaram_mahal.jpg'
import avcFlagImage from '../../assets/images/branding/avc_flag.jpeg'

export default function BallotHeader({ className = '' }) {
  const electionDay = new Intl.DateTimeFormat('ta-IN', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date())

  return (
    <header className={`booth-ballot-header ${className}`.trim()}>
      <img className="booth-voting-logo" src={agaramMahalImage} alt="அகரம் மகால்" />
      <div className="booth-voting-masthead">
        <h2 style={{ fontSize: '18px' }}>அகரம் வெள்ளாஞ்செட்டியார் சங்கம்</h2>
        <p style={{ fontSize: '9px' }}>பதிவு எண் : S. 14/1957 அகரமகால், அன்னதானப்பட்டி, சேலம் - 636 002</p>
        <p>தேர்தல் நாள் : {electionDay}</p>
      </div>
      <img className="booth-voting-flag" src={avcFlagImage} alt="அகரம் வெள்ளாஞ்செட்டியார் சங்கக் கொடி" />
    </header>
  )
}
