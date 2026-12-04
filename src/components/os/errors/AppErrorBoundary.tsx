'use client';
import {Component,type ReactNode} from 'react';
import ErrorMessage from './ErrorMessage';
export default class AppErrorBoundary extends Component<{children:ReactNode},{error:string|null}>{
 state:{error:string|null}={error:null};
 static getDerivedStateFromError(error:unknown){return {error:error instanceof Error?error.message:'This app could not render.'};}
 render(){return this.state.error ? <div className="p-4 space-y-3"><h2 className="font-semibold">This app encountered an error</h2><ErrorMessage>{this.state.error}</ErrorMessage><button type="button" className="ui-button" onClick={()=>this.setState({error:null})}>Try again</button></div>:this.props.children;}
}
