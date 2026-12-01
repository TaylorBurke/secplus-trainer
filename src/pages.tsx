function Placeholder({ title }: { title: string }) {
  return (
    <section>
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-2 text-slate-600">Placeholder page.</p>
    </section>
  )
}

export const Home = () => <Placeholder title="Home" />
export const Quiz = () => <Placeholder title="Quiz" />
export const Cards = () => <Placeholder title="Cards" />
export const Pbq = () => <Placeholder title="PBQ" />
export const Objectives = () => <Placeholder title="Objectives" />
export const Settings = () => <Placeholder title="Settings" />
