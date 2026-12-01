#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

int32_t view_ref_Node(const Node *n) {
    return n->value;
}

int main(void) {
    TSC_INIT();
    Node *x = tsc_arc_alloc(sizeof(Node));
    x->value = 42;
    tsc_out_i32(view_ref_Node(x));
    tsc_out_ch('\n');
    tsc_arc_release(x);
    return 0;
}
