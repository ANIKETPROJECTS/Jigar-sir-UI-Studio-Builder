import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthGate } from '@/components/auth-gate';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { PrismDataProvider, UiProvider } from '@/mock/store';
import { AppShell } from '@/components/app-shell';
import Workspace from '@/pages/workspace';
import ClientsList from '@/pages/clients-list';
import ContactsList from '@/pages/contacts-list';
import ClientForm from '@/pages/client-form';
import ClientDetails from '@/pages/client-details';
import ProjectsList from '@/pages/projects-list';
import ProjectForm from '@/pages/project-form';
import ProjectDetails from '@/pages/project-details';
import EnquiriesList from '@/pages/enquiries-list';
import QuotesList from '@/pages/quotes-list';
import UserManagement from '@/pages/user-management';
import ArchiveList from '@/pages/archive-list';
import ActivityLog from '@/pages/activity-log';
import AnalyticsPage from '@/pages/analytics-page';

const queryClient = new QueryClient();

function Router() {
  return (
    <AppShell>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/" component={Workspace} />
          <Route path="/enquiries" component={EnquiriesList} />
          <Route path="/quotes" component={QuotesList} />
          <Route path="/users" component={UserManagement} />
          <Route path="/archive" component={ArchiveList} />
          <Route path="/activity" component={ActivityLog} />
          <Route path="/analytics" component={AnalyticsPage} />
          <Route path="/clients" component={ClientsList} />
          <Route path="/contacts" component={ContactsList} />
          <Route path="/clients/new">{() => <ClientForm key="new" />}</Route>
          <Route path="/clients/:id/view">{(p) => <ClientDetails key={p.id} />}</Route>
          <Route path="/clients/:id">{(p) => <ClientForm key={p.id} />}</Route>
          <Route path="/projects" component={ProjectsList} />
          <Route path="/projects/new">{() => <ProjectForm key="new" />}</Route>
          <Route path="/projects/:id/view">{(p) => <ProjectDetails key={p.id} />}</Route>
          <Route path="/projects/:id">{(p) => <ProjectForm key={p.id} />}</Route>
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </AppShell>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <PrismDataProvider>
          <UiProvider>
            <AuthGate>
              <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
                <Router />
              </WouterRouter>
            </AuthGate>
            <Toaster />
          </UiProvider>
        </PrismDataProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
