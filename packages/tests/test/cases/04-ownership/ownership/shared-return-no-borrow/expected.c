#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

Node *share_arc_Node(Node *n) {
    tsc_arc_retain(n);
    return n;
}

int main(void) {
    TSC_INIT();
    Node *x = tsc_arc_alloc(sizeof(Node));
    x->value = 42;
    Node *s = share_arc_Node(x);
    x->value = 99;
    tsc_out_i32(x->value);
    tsc_out_ch('\n');
    tsc_arc_release(s);
    tsc_arc_release(x);
    return 0;
}
