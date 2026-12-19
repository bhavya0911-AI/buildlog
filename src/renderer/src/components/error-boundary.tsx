import { Component, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'

interface Props {
  resetKey: string
  children: ReactNode
}

interface State {
  error: Error | null
}

/** Keeps an unexpected render error inside one page from blanking the whole window. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <Empty className="min-h-[60vh]">
        <EmptyHeader>
          <EmptyTitle>Something on this screen could not be shown</EmptyTitle>
          <EmptyDescription>{this.state.error.message || 'Try opening this item again.'}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={() => this.setState({ error: null })}>Try again</Button>
        </EmptyContent>
      </Empty>
    )
  }
}
