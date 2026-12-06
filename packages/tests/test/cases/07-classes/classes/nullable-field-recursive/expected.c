#include "runtime.h"
#include <stdlib.h>

typedef struct Node Node;
struct Node { int32_t value; Node *next; };

static void Node_free(Node *self) {
    if (!self) return;
    if (self->next != NULL) { Node_free(self->next); tsc_free(self->next); }
}

void work(void) {
    Node a = { .value = 0, .next = NULL };
    a.value = 1;
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = (Node){ .value = 0, .next = NULL };
    if (a.next != NULL) { Node_free(a.next); tsc_free(a.next); }
    a.next = _heap_0;
    a.next->value = 2;
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = (Node){ .value = 0, .next = NULL };
    if (a.next->next != NULL) { Node_free(a.next->next); tsc_free(a.next->next); }
    a.next->next = _heap_1;
    a.next->next->value = 3;
    if (a.next->next != NULL) {
        tsc_out_i32(a.next->next->value);
        tsc_out_ch('\n');
    }
    Node_free(&a);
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
