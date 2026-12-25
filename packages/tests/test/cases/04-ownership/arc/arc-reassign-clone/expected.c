#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

static Node *Node_clone(const Node *self) {
    Node *_r = (Node *)tsc_arc_alloc(sizeof(Node));
    *_r = *self;
    _r->_refcount = 1;
    _r->_weakcount = 0;
    return _r;
}

void run(void) {
    Node *a = tsc_arc_alloc(sizeof(Node));
    a->value = 7;
    Node *c = tsc_arc_alloc(sizeof(Node));
    { Node *_tsc_arc_r = Node_clone(a); if (c != NULL) { tsc_arc_release(c); } c = _tsc_arc_r; }
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
    tsc_out_i32(c->value);
    tsc_out_ch('\n');
    tsc_arc_release(c);
    tsc_arc_release(a);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
