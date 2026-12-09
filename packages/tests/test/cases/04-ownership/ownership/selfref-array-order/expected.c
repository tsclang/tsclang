#include "runtime.h"

typedef struct Node Node;
typedef struct { Node *data; size_t length; size_t capacity; } Array_Node;
struct Node { int32_t v; Array_Node kids; };

#define tsc_array_free_Node(arr) do { Array_Node *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Node_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node(arr, ...) do { Array_Node *_a_ = (arr); Node _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void Node_free(Node *self) {
    if (!self) return;
    tsc_array_free_Node(&self->kids);
}

void _tsc_main(void) {
    Node n = {0};
    Node kid = {0};
    kid.v = 7;
    tsc_array_push_Node(&n.kids, kid);
    kid = (Node){0};
    tsc_out_u64((uint64_t)n.kids.length);
    tsc_out_ch('\n');
    tsc_out_i32(n.kids.data[0].v);
    tsc_out_ch('\n');
    Node_free(&kid);
    Node_free(&n);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
