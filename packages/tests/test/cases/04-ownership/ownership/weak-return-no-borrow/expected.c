#include "runtime.h"

typedef struct Node Node;
struct Node { int32_t _refcount; int32_t _weakcount; int32_t value; Node *next; Node *prev; };

Node *getWeak_weak_Node(Node *n) {
    return n;
}

int main(void) {
    TSC_INIT();
    Node *a = tsc_arc_alloc(sizeof(Node));
    a->value = 1;
    Node *b = tsc_arc_alloc(sizeof(Node));
    b->value = 2;
    b->prev = a;
    const Node *w = getWeak_weak_Node(b->prev);
    a->value = 99;
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
    tsc_arc_release(b);
    tsc_arc_release(a);
    return 0;
}
