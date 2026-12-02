'use client';
import WorkModule from './WorkModule';
/** Compatibility for saved Inbox/notification links; Work owns the only review queue. */
export default function AttentionModule(){return <WorkModule payload={{view:'review'}}/>;}
