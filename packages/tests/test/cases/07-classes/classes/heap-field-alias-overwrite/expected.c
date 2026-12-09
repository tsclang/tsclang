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
    Node *b = _heap_1;
    b->value = 7;
    Node *_heap_2 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_2 = (Node){ .value = 0, .next = NULL };
    a->next = _heap_2;
    if (a->next != NULL) { Node_free(a->next); tsc_free(a->next); }
    a->next = b;
    b = NULL;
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
