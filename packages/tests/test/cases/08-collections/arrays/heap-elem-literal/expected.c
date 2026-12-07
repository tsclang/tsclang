#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t val; } Node;
typedef struct { Node * *data; size_t length; size_t capacity; } Array_Node;

#define tsc_array_free_Node(arr) do { Array_Node *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Node_destructor(_a_->data[_i_]); tsc_free(_a_->data[_i_]); } } if (_a_->capacity > 0) free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node(arr, ...) do { Array_Node *_a_ = (arr); Node * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node **)realloc(_a_->data, _nc_ * sizeof(Node *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Node Node_new(int32_t v) {
    Node self = {0};
    self.val = v;
    return self;
}

static void Node_destructor(Node *n) {
}

void _tsc_main(void) {
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = Node_new(10);
    Node *_heap_2 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_2 = Node_new(20);
    Node * _arr_data_0[] = {_heap_1, _heap_2};
    Array_Node arr = (Array_Node){.data = _arr_data_0, .length = 2, .capacity = 2};
    String _tmp_3 = tsc_u64_to_string((uint64_t)(arr.length));
    tsc_out_string(_tmp_3);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_3);
    String _tmp_4 = tsc_i32_to_string(arr.data[1]->val);
    tsc_out_string(_tmp_4);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_4);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
