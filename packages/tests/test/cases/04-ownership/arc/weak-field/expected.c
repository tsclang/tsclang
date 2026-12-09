#include "runtime.h"

typedef struct Node Node;
struct Node { int32_t _refcount; int32_t _weakcount; int32_t value; Node *next; };

static void Node_free(Node *self) {
    if (!self) return;
    tsc_weak_release(self->next);
}

int main(void) {
    TSC_INIT();
    Node *n = tsc_arc_alloc(sizeof(Node));
    n->value = 1;
    n->next = NULL;
    Node *w = tsc_weak_create(n);
    tsc_out_i32(n->value);
    tsc_out_ch('\n');
    tsc_weak_release(w);
    Node_free(n); tsc_arc_release(n);
    return 0;
}
