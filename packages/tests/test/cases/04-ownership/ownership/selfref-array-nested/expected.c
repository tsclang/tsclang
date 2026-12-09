#include "runtime.h"

typedef struct Node Node;
typedef struct { Node *data; size_t length; size_t capacity; } Array_Node;
typedef struct { Array_Node *data; size_t length; size_t capacity; } Array_Array_Node;
struct Node { int32_t v; Array_Array_Node grid; };

#define tsc_array_free_Node(arr) do { Array_Node *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Node_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
static void Node_free(Node *);
static inline void tsc_array_free_Array_Node(Array_Array_Node *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_Node(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }
#define tsc_array_push_Node(arr, ...) do { Array_Node *_a_ = (arr); Node _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void Node_free(Node *self) {
    if (!self) return;
    tsc_array_free_Array_Node(&self->grid);
}

void _tsc_main(void) {
    Node n = {0};
    n.v = 5;
    tsc_out_u64((uint64_t)n.grid.length);
    tsc_out_ch('\n');
    tsc_out_i32(n.v);
    tsc_out_ch('\n');
    Node_free(&n);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
