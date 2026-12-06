#include "runtime.h"
#include <stdlib.h>

typedef struct Node Node;
struct Node { int32_t value; Node *next; };

static void Node_destructor(Node *n) {
}

void work(void) {
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = (Node){ .value = 0, .next = NULL };
    Node *a = _heap_0;
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = (Node){ .value = 0, .next = NULL };
    a->next = _heap_1;
    Node *_heap_2 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_2 = (Node){ .value = 0, .next = NULL };
    a->next->next = _heap_2;
    a->next->next->value = 3;
    tsc_out_i32(a->next->next->value);
    tsc_out_ch('\n');
    if (a->next != NULL && a->next->next != NULL) { Node_destructor(a->next->next); tsc_free(a->next->next); }
    if (a->next != NULL) { Node_destructor(a->next); tsc_free(a->next); }
    if (a != NULL) { Node_destructor(a); tsc_free(a); }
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
