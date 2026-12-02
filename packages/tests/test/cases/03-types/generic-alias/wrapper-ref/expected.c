#include "runtime.h"

typedef struct { int32_t value; } Node;

int32_t view_ref_Node(const Node *n) {
    return n->value;
}

int main(void) {
    TSC_INIT();
    Node x = {0};
    x.value = 42;
    tsc_out_i32(view_ref_Node(&x));
    tsc_out_ch('\n');
    return 0;
}
