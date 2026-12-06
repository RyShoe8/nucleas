import Script from 'next/script';

/**
 * Browser extensions (Grammarly, translators) and third-party scripts
 * (Cookie-Script) sometimes move or replace nodes React rendered. React then
 * throws "Failed to execute 'removeChild' on 'Node'" during commit, and the
 * whole app falls into "This page couldn't load". This guard turns those two
 * calls into no-ops when the node is no longer where React expects it.
 * See https://github.com/facebook/react/issues/11538.
 */
export default function DomMutationGuard() {
  return (
    <Script id="dom-mutation-guard" strategy="beforeInteractive">
      {`(function(){
  if (typeof Node !== 'function' || !Node.prototype || Node.prototype.__nucleasGuard) return;
  Node.prototype.__nucleasGuard = true;
  var removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function(child){
    if (child && child.parentNode !== this) {
      if (console && console.warn) console.warn('[dom-guard] skipped removeChild of a node moved by another script', child);
      return child;
    }
    return removeChild.apply(this, arguments);
  };
  var insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function(newNode, ref){
    if (ref && ref.parentNode !== this) {
      if (console && console.warn) console.warn('[dom-guard] insertBefore reference was moved by another script', ref);
      return insertBefore.call(this, newNode, null);
    }
    return insertBefore.apply(this, arguments);
  };
})();`}
    </Script>
  );
}
