#include "runtime.h"
#include <stdlib.h>

typedef struct Node Node;
struct Node { int32_t value; Node *next; };

static void Node_free(Node *self) {
    if (!self) return;
    if (self->next != NULL) { Node_free(self->next); tsc_free(self->next); }
}

void _tsc_main(void) {
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = (Node){ .value = 0, .next = NULL };
    Node *a = _heap_0;
    if (a->value == 1) {
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = (Node){ .value = 0, .next = NULL };
        a->next = _heap_1;
    }
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
    if (a != NULL) { Node_free(a); tsc_free(a); }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
