#include "runtime.h"

typedef struct { int32_t id; } Node;
typedef struct { bool ok; union { Node * value; TscError error; }; } Result_Node___TscError;

static Node _node_pool[4];
static uint8_t _node_pool_mask = 0;

static Node *Node_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_node_pool_mask & ((uint8_t)1 << _i))) {
            _node_pool_mask |= ((uint8_t)1 << _i);
            return &_node_pool[_i];
        }
    }
    return NULL;
}

Result_Node___TscError make(void) {
    Node *_pool_0 = Node_alloc();
    if (_pool_0 == NULL) {
        return (Result_Node___TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Node") }};
    }
    *_pool_0 = (Node){0};
    Node *n = _pool_0;
    n->id = 1;
    return (Result_Node___TscError){.ok = true, .value = n};
}

int main(void) {
    TSC_INIT();
    return 0;
}
