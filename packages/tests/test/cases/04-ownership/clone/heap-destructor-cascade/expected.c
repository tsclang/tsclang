#include "runtime.h"
#include <stdlib.h>

typedef struct Node Node;
struct Node { int32_t v; Node *next; };

static Node Node_new(int32_t v) {
    Node self = {0};
    self.v = v;
    self.next = NULL;
    return self;
}

static Node *Node_clone(const Node *self) {
    Node *_r = (Node *)tsc_malloc(sizeof(Node));
    *_r = *self;
    if (self->next != NULL) { _r->next = Node_clone(self->next); }
    return _r;
}

static void Node_destructor(Node *n) {
    if (n->next != NULL) { Node_destructor(n->next); tsc_free(n->next); }
}

void run(void) {
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = Node_new(5);
    Node *b = _heap_0;
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = Node_new(1);
    Node *a = _heap_1;
    a->next = b;
    b = NULL;
    const Node *c = Node_clone(a);
    c->next->v = 99;
    tsc_out_i32(a->next->v);
    tsc_out_ch('\n');
    tsc_out_i32(c->next->v);
    tsc_out_ch('\n');
    if (c != NULL) { Node_destructor(c); tsc_free(c); }
    if (a != NULL) { Node_destructor(a); tsc_free(a); }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_heap());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_heap());
    return 0;
}
