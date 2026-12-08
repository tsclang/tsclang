#include "runtime.h"
#include <stdlib.h>

typedef struct Node Node;
struct Node { int32_t value; Node *next; };

static Node Node_new(int32_t v) {
    Node self = {0};
    self.value = v;
    self.next = NULL;
    return self;
}

static void Node_destructor(Node *n) {
    if (n->next != NULL) { Node_destructor(n->next); tsc_free(n->next); }
}

int32_t _tsc_main(void) {
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = Node_new(2);
    Node *child = _heap_0;
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = Node_new(1);
    Node *root = _heap_1;
    child->next = root;
    root = NULL;
    int32_t _ret_2 = child->next->value;
    if (child->next != NULL) { Node_destructor(child->next); tsc_free(child->next); }
    if (child != NULL) { Node_destructor(child); tsc_free(child); }
    return _ret_2;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(_tsc_main());
    tsc_out_ch('\n');
    return _tsc_main();
}
