#include "runtime.h"
#include <stdlib.h>

typedef struct Node Node;
struct Node { int32_t value; Node *next; };

static void Node_free(Node *self) {
    if (!self) return;
    if (self->next != NULL) { Node_free(self->next); tsc_free(self->next); }
}

void work(void) {
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = (Node){ .value = 0, .next = NULL };
    Node *a = _heap_0;
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = (Node){ .value = 0, .next = NULL };
    Node *n = _heap_1;
    n->value = 5;
    a->next = n;
    n = NULL;
    tsc_out_i32(a->next->value);
    tsc_out_ch('\n');
    if (a != NULL) { Node_free(a); tsc_free(a); }
}

void _tsc_main(void) {
    work();
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
